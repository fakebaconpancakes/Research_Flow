"""Single-worker local API. Conversation checkpoints persist across restarts."""
import asyncio
import json
import os
from threading import Lock
from typing import Literal
from uuid import uuid4

from dotenv import load_dotenv
import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Path, Query
from fastapi.responses import StreamingResponse
from langgraph.checkpoint.sqlite import SqliteSaver
from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAIError
from pydantic import BaseModel, Field, model_validator

from . import DATABASE_PATH, PROJECT_ROOT
from .demo import Demo, SHORTCUTS
from .providers import Live, openalex_neighbors
from .reports import (MAX_CHAT_TURNS, MAX_RESEARCH_TURNS, ReportReferenceError, generate_conversation_document,
                     generate_research_document, is_research_turn)
from .workflow import build_graph

load_dotenv(PROJECT_ROOT / ".env")
app = FastAPI(title="ResearchFlow")
DATABASE = str(DATABASE_PATH)
lock = Lock()
active = set()
generating_reports = set()


class ResearchRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    thread_id: str = Field(default_factory=lambda: uuid4().hex, pattern=r"^[\w-]{1,80}$")
    mode: Literal["demo", "live"] = "demo"
    fail: Literal["web", "papers", "both"] | None = None

    @model_validator(mode="after")
    def validate_input(self):
        """Reject empty prompts and failure simulations outside demo mode."""
        self.question = self.question.strip()
        if not self.question or (self.mode == "live" and self.fail):
            raise ValueError("Enter a question and use simulated failures only in demo mode.")
        return self


class Run:
    def __init__(self, request):
        """Initialize the event log and progress counters for one run."""
        self.id = uuid4().hex
        self.mode = request.mode
        self.thread = f"{request.mode}:{request.thread_id}"
        self.events = []
        self.node = None
        self.pass_number = 0
        self.done = False

    def emit(self, kind, **fields):
        """Record an event for live clients and release the thread when the run ends."""
        with lock:
            if kind == "node_started":
                self.node = fields["node"]
                if self.node == "researcher":
                    self.pass_number += 1
            self.events.append({
                "type": kind, "run_id": self.id, "sequence": len(self.events) + 1,
                "node": self.node, "pass": self.pass_number, **fields,
            })
            if kind in ("run_completed", "run_failed"):
                self.done = True
                active.remove(self.thread)

    def execute(self, request):
        """Run the graph for this thread and publish its result or failure."""
        self.emit("run_started", question=request.question, mode=request.mode)
        try:
            provider = Demo(request.fail) if request.mode == "demo" else Live()
            config = {"configurable": {"thread_id": self.thread}}
            with SqliteSaver.from_conn_string(DATABASE) as saver:
                graph = build_graph(provider, saver, trace=lambda message: None, emit=self.emit)
                result = graph.invoke({"question": request.question}, config)
        except Exception as exc:
            self.emit("run_failed", error=type(exc).__name__, status=getattr(exc, "status_code", None))
            return
        self.emit("run_completed", report=result["report"], clarification=bool(result["clarification"]),
                  intent=result["intent"])


runs: dict[str, Run] = {}


@app.get("/papers/{paper_id}")
def neighbors(paper_id: str = Path(pattern="^W[0-9]+$")):
    """Load citation metadata on demand, outside the agent's evidence set."""
    try:
        return openalex_neighbors(paper_id)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 429:
            raise HTTPException(429, "OpenAlex is rate limited. Try again later.") from exc
        raise HTTPException(502, "Citation data is temporarily unavailable.") from exc
    except (httpx.RequestError, ValueError) as exc:
        raise HTTPException(502, "Citation data is temporarily unavailable.") from exc


def live_ready():
    """Check for the two keys required to start live research."""
    return all(os.getenv(key, "").strip() for key in ("DEEPSEEK_API_KEY", "TAVILY_API_KEY"))


@app.get("/runs/model")
def live_model():
    """Return the model name and whether live research is configured."""
    return {"model": Live.model_name(), "configured": live_ready()}


@app.get("/runs/conversations")
def conversations():
    """List saved conversations for the history picker."""
    with SqliteSaver.from_conn_string(DATABASE) as saver:
        saver.setup()
        threads = saver.conn.execute(
            """SELECT thread_id FROM checkpoints
               WHERE checkpoint_ns = '' AND (thread_id LIKE 'demo:%' OR thread_id LIKE 'live:%')
               GROUP BY thread_id ORDER BY MAX(checkpoint_id) DESC"""
        ).fetchall()
        result = []
        for (thread,) in threads:
            config = {"configurable": {"thread_id": thread}}
            saved = saver.get_tuple(config)
            history = saved.checkpoint["channel_values"].get("history", []) if saved else []
            if history:
                mode, thread_id = thread.split(":", 1)
                result.append({"mode": mode, "thread_id": thread_id, "title": history[0]["question"]})
        return result


def completed_checkpoints(saver, checkpoint):
    # Only checkpoints that wrote conversation history mark completed turns.
    """Walk backward through checkpoints that completed a turn."""
    while checkpoint:
        state = checkpoint.checkpoint["channel_values"]
        updated = checkpoint.checkpoint.get("updated_channels") or ()
        if "history" in updated:
            yield checkpoint, state
        checkpoint = saver.get_tuple(checkpoint.parent_config) if checkpoint.parent_config else None


def saved_evidence(saver, checkpoint, turn_index):
    """Read a completed turn's pass snapshots from its checkpoint ancestry."""
    match = next(((saved, state) for saved, state in completed_checkpoints(saver, checkpoint)
                  if len(state["history"]) == turn_index + 1), None)
    if not match:
        return None
    checkpoint, state = match
    if state.get("clarification") or state.get("intent", "RESEARCH") != "RESEARCH":
        return None

    scope = state.get("scope") or state.get("question")
    passes, queries = [], {}
    while checkpoint:
        state = checkpoint.checkpoint["channel_values"]
        updated = checkpoint.checkpoint.get("updated_channels") or ()
        number = state.get("attempts", 0)
        if "question" in updated:
            break
        if number and "sources" in updated:
            queries[number] = state.get("query")
        if number and "findings" in updated and "gaps" in updated:
            sources = []
            for source in state.get("sources", []):
                metadata = {key: value for key, value in source.items() if key not in ("text", "pdf_passages")}
                metadata["pdf_pages"] = [passage["page"] for passage in source.get("pdf_passages", [])]
                sources.append(metadata)
            passes.append({
                "pass": number, "sources": sources,
                "objectives": state.get("objectives", []),
                "assessments": state.get("assessments", []),
                "findings": state.get("findings", []), "gaps": state["gaps"],
                "next_query": state.get("query"),
                "next_node": "researcher" if "branch:to:researcher" in updated else "responder",
            })
        checkpoint = saver.get_tuple(checkpoint.parent_config) if checkpoint.parent_config else None
    if not passes:
        return None
    for snapshot in passes:
        snapshot["search_query"] = queries.get(snapshot["pass"])
    return {"scope": scope, "passes": list(reversed(passes))}


@app.get("/runs/conversations/{mode}/{thread_id}")
def conversation(mode: Literal["demo", "live"], thread_id: str = Path(pattern=r"^[\w-]{1,80}$"),
                 evidence_turn: int | None = Query(default=None, ge=0)):
    """Load a conversation and optionally retrieve evidence for one turn."""
    config = {"configurable": {"thread_id": f"{mode}:{thread_id}"}}
    with SqliteSaver.from_conn_string(DATABASE) as saver:
        saved = saver.get_tuple(config)
        history = saved.checkpoint["channel_values"].get("history", []) if saved else []
        if not history:
            raise HTTPException(404, "Conversation has no saved messages.")
        response = {"turns": history}
        if evidence_turn is not None:
            if evidence_turn >= len(history):
                raise HTTPException(404, "This turn is not saved.")
            response["evidence"] = saved_evidence(saver, saved, evidence_turn)
        return response


class ReportRequest(BaseModel):
    turn_count: int = Field(ge=1)


@app.post("/runs/conversations/{mode}/{thread_id}/report")
def conversation_report(request: ReportRequest, mode: Literal["demo", "live"],
                        thread_id: str = Path(pattern=r"^[\w-]{1,80}$")):
    """Build a document from saved turns and prevent duplicate generation for the same thread."""
    thread = f"{mode}:{thread_id}"
    with lock:
        if thread in generating_reports:
            raise HTTPException(409, "A report is already being generated for this conversation.")
        generating_reports.add(thread)
    try:
        config = {"configurable": {"thread_id": thread}}
        with SqliteSaver.from_conn_string(DATABASE) as saver:
            saved = saver.get_tuple(config)
            history = saved.checkpoint["channel_values"].get("history", []) if saved else []
            if not history:
                raise HTTPException(404, "Conversation has no saved messages.")
            if len(history) != request.turn_count:
                raise HTTPException(409, "The saved conversation changed. Reopen it before generating a report.")
            numbered = list(enumerate(history, 1))
            research_turns = [number for number, turn in numbered if is_research_turn(turn)]
            states = {}
            if research_turns:
                pending = set(research_turns[-MAX_RESEARCH_TURNS:])
                for _, state in completed_checkpoints(saver, saved):
                    number = len(state["history"])
                    if number in pending and state.get("attempts", 0):
                        states[number] = state
                        pending.remove(number)
                        if not pending:
                            break
                if not states:
                    raise HTTPException(409, "Saved research evidence is unavailable. The existing brief is still available.")
        if mode == "demo" and not research_turns:
            raise HTTPException(409, "Complete a demo research question to view its report.")
        if mode == "live" and not os.getenv("DEEPSEEK_API_KEY"):
            raise HTTPException(503, "Set DEEPSEEK_API_KEY to generate a report.")
        try:
            ask = Demo.report if mode == "demo" else Live().ask
            if research_turns:
                included = sorted(states)
                document = generate_research_document(ask, [(number, states[number]) for number in included])
                eligible_count = len(research_turns)
            else:
                batch = numbered[-MAX_CHAT_TURNS:]
                document = generate_conversation_document(ask, batch)
                included = [number for number, _ in batch]
                eligible_count = len(numbered)
        except (OpenAIError, ValueError) as exc:
            if mode == "demo":
                reason = "Could not assemble the demo report from the saved evidence."
            elif isinstance(exc, APITimeoutError):
                reason = "DeepSeek timed out while writing the report."
            elif isinstance(exc, APIConnectionError):
                reason = "Could not connect to DeepSeek to write the report."
            elif isinstance(exc, APIStatusError):
                reason = f"DeepSeek rejected the report request (HTTP {exc.status_code})."
                if exc.status_code == 429:
                    reason = "DeepSeek rate-limited the report request (HTTP 429)."
                elif exc.status_code >= 500:
                    reason = f"DeepSeek hit a server error while writing the report (HTTP {exc.status_code})."
            elif isinstance(exc, ReportReferenceError):
                reason = "DeepSeek cited evidence outside the saved research, so the draft was discarded."
            elif isinstance(exc, ValueError):
                reason = "DeepSeek returned a report that did not match the required format."
            else:
                reason = "DeepSeek could not complete the report request."
            raise HTTPException(502, f"{reason} Your saved brief or conversation is still available.") from exc
        return {**document, "turn_count": len(history), "included_turns": included,
                "omitted_turns": eligible_count - len(included)}
    finally:
        with lock:
            generating_reports.remove(thread)


@app.post("/runs", status_code=202)
def start_run(request: ResearchRequest, tasks: BackgroundTasks):
    """Reserve the thread and schedule its workflow in the background."""
    if request.mode == "demo":
        request.question = SHORTCUTS.get(request.question, request.question)
    else:
        if not live_ready():
            raise HTTPException(503, "Live mode requires DEEPSEEK_API_KEY and TAVILY_API_KEY.")
    run = Run(request)
    with lock:
        if run.thread in active:
            raise HTTPException(409, "This conversation already has a running question.")
        # Keep recent traces available for clients that reconnect after completion.
        if len(runs) >= 100:
            oldest = next((key for key, item in runs.items() if item.done), None)
            if oldest is None:
                raise HTTPException(503, "All run slots are busy.")
            del runs[oldest]
        active.add(run.thread)
        runs[run.id] = run
    tasks.add_task(run.execute, request)
    return {"run_id": run.id, "thread_id": request.thread_id, "events": f"/runs/{run.id}/events"}


@app.get("/runs/{run_id}/events")
async def stream(run_id: str, last_event_id: int = Header(default=0, ge=0), playback: bool = False):
    """Stream workflow events from the client's last received event."""
    with lock:
        run = runs.get(run_id)
        if run is None:
            raise HTTPException(404, "Run unavailable or expired.")
        if last_event_id > len(run.events):
            raise HTTPException(400, "Event cursor is ahead of this run.")

    async def replay():
        """Send saved events and wait for new ones until the run finishes."""
        cursor = last_event_id
        while True:
            with lock:
                pending = run.events[cursor:]
                done = run.done
            for event in pending:
                cursor = event["sequence"]
                yield f"id: {cursor}\ndata: {json.dumps(event)}\n\n"
                if playback and run.mode == "demo":
                    # Pace the presentation of recorded events without delaying searches.
                    delay = {"node_started": 0.65, "tool_started": 0.45}.get(event["type"])
                    if delay:
                        await asyncio.sleep(delay)
            if done:
                return
            await asyncio.sleep(0.1)

    return StreamingResponse(replay(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
