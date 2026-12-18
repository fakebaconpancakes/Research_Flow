"""Run ResearchFlow in a terminal."""
import argparse
import os
import sys
from uuid import uuid4

from dotenv import load_dotenv
from langgraph.checkpoint.sqlite import SqliteSaver
from openai import APIConnectionError, APIStatusError, OpenAIError

from . import DATABASE_PATH, PROJECT_ROOT
from .demo import Demo, SHORTCUTS
from .providers import Live, request_issue
from .workflow import build_graph


def model_error(exc, model):
    # Keep request headers, provider response bodies and user prompts out of logs.
    """Turn a model failure into a short message for the terminal."""
    if isinstance(exc, APIStatusError):
        status = exc.status_code
        advice = {
            400: f"Request rejected ({request_issue(exc)}).",
            401: "Check the model API key.",
            403: "Check API key permissions and model access.",
            404: "Check the configured model name and availability.",
            429: "Check quota and rate limits before retrying.",
            503: "Service temporarily unavailable. Wait a minute and retry.",
        }.get(status, "Check provider access and request settings.")
        if status >= 500 and status != 503:
            advice = "Server error. Retry shortly. If it persists, check provider status."
        return f"{model} returned HTTP {status}. {advice}"
    if isinstance(exc, APIConnectionError):
        return f"Could not reach {model}. Check network access and retry."
    return f"{model} failed ({type(exc).__name__}). Check structured output support."


def main():
    """Run the interactive CLI or answer a single command-line question."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--thread", default=uuid4().hex[:12])
    parser.add_argument("--demo", action="store_true", help="Offline crop disease examples")
    parser.add_argument("--fail", choices=["web", "papers", "both"], help="Demo timeout")
    parser.add_argument("--db", default=str(DATABASE_PATH))
    parser.add_argument("question", nargs="?")
    args = parser.parse_args()
    if args.fail and not args.demo:
        parser.error("--fail requires --demo")
    if args.demo:
        print("Offline demo - recorded research walkthrough")
        for number, question in SHORTCUTS.items():
            print(f"{number}. {question}")
        provider = Demo(args.fail)
    else:
        load_dotenv(PROJECT_ROOT / ".env")
        missing = []
        if not os.getenv("DEEPSEEK_API_KEY"):
            missing.append("DEEPSEEK_API_KEY")
        if not os.getenv("TAVILY_API_KEY"):
            missing.append("TAVILY_API_KEY")
        if missing:
            parser.error("Set " + ", ".join(missing) + " in .env or run with --demo")
        provider = Live()
        print(f"Model: {provider.model} via {provider.client.base_url.host}")
    print("Thread:", args.thread)
    mode = "demo" if args.demo else "live"
    config = {"configurable": {"thread_id": f"{mode}:{args.thread}"}}
    with SqliteSaver.from_conn_string(args.db) as saver:
        graph = build_graph(provider, saver)
        while True:
            question = args.question
            if question is None:
                try:
                    question = input("You (/retry, /evidence, /exit)> ")
                except EOFError:
                    break
            question = question.strip()
            if question == "/exit":
                break
            if question == "/evidence":
                state = graph.get_state(config).values
                if not state.get("findings"):
                    print("No evidence for this turn.")
                for item in state.get("findings", []):
                    page = f", PDF p. {item['page']}" if item.get("page") else ""
                    print(f"[{item['source_id']}{page}] {item['claim']}\n  {item['passage']}")
                if args.question is not None:
                    break
                continue
            if not question:
                if args.question is not None:
                    parser.error("Enter a research question")
                continue
            if args.demo:
                question = SHORTCUTS.get(question, question)
            graph_input = {"question": question}
            if question == "/retry":
                pending = graph.get_state(config).next
                if not pending:
                    print("No interrupted step in this thread.")
                    if args.question is not None:
                        return 1
                    continue
                print(f"Resuming {pending[0]} from the saved checkpoint.")
                graph_input = None
            try:
                result = graph.invoke(graph_input, config)
                print(result["report"])
            except (OpenAIError, ValueError) as exc:
                print(model_error(exc, getattr(provider, "model", "Demo")), file=sys.stderr)
                print("Use /retry to resume this step.", file=sys.stderr)
                if args.question is not None:
                    return 1
            if args.question is not None:
                break
    return 0


if __name__ == "__main__":
    sys.exit(main())
