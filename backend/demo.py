"""Replay the saved cassava demo through the same research graph as live runs."""
import json
import re
from pathlib import Path

from .providers import Comparison, Evaluation, Finding, Plan, PlannerDecision


FIXTURE = json.loads(Path(__file__).with_name("demo_fixture.json").read_text(encoding="utf-8"))
QUESTIONS = [item["text"] for item in FIXTURE["questions"]]
QUESTION, NURU_QUESTION, FOLLOWUP = QUESTIONS
SHORTCUTS = dict(zip(("1", "2", "3"), QUESTIONS))
PASSES = {entry["query"]: entry for research in FIXTURE["research"].values() for entry in research["passes"]}
RESEARCH_BY_SCOPE = {research["scope"]: research for research in FIXTURE["research"].values()}
CITATION = re.compile(r"\[(\d+)\]")


class Demo:
    def __init__(self, fail=None):
        """Bind the recorded tools and set up optional failure simulation."""
        self.fail = fail
        self.query = None
        self.tools = {"Tavily": self.web, "OpenAlex": self.papers}

    def web(self, query):
        """Return the recorded Tavily results for the current query."""
        self.query = query
        if self.fail in ("web", "both"):
            raise TimeoutError
        return PASSES.get(query, {}).get("sources", {}).get("Tavily", [])

    def papers(self, query):
        """Return the recorded OpenAlex results for the current query."""
        self.query = query
        if self.fail in ("papers", "both"):
            raise TimeoutError
        return PASSES.get(query, {}).get("sources", {}).get("OpenAlex", [])

    def plan(self, question, history):
        """Choose the recorded plan or answer a follow-up from saved evidence."""
        question = SHORTCUTS.get(question, question)
        initial = next((turn for turn in reversed(history)
                        if turn["question"] == QUESTION and turn.get("intent") == "RESEARCH"), None)
        if question == FOLLOWUP and initial:
            return PlannerDecision(intent="CONTEXT_FOLLOWUP", answer=self.followup_answer(initial["answer"]))
        if question == QUESTION or (question == NURU_QUESTION and initial):
            record = FIXTURE["research"]["1" if question == QUESTION else "3"]
            self.query = record["passes"][0]["query"]
            return PlannerDecision(intent="RESEARCH", scope=record["scope"],
                                   objectives=record["objectives"], query=self.query,
                                   requirements=record["requirements"])
        return Plan(clarification="Start the demo with the first research question.")

    @staticmethod
    def followup_answer(report):
        """Link the recorded follow-up to sources that survived the replay."""
        by_url = {}
        for line in report.splitlines():
            if line.startswith("[") and " - " in line:
                match = CITATION.match(line)
                if match:
                    by_url[line.rsplit(" - ", 1)[1]] = (match[1], line)
        saved = FIXTURE["followup"]
        targets = saved["references"]
        if not all(url in by_url for url in targets.values()):
            return ("The recorded follow-up depends on field findings that are missing in this run. "
                    "The Evidence workspace shows which requirements the available sources support.")
        answer = CITATION.sub(lambda match: f"[{by_url[targets[match[1]]][0]}]", saved["answer"])
        if not CITATION.search(answer):
            return answer
        sources = "\n".join(by_url[url][1] for url in targets.values())
        return f"{answer}\n\nSources\n{sources}"

    def evaluate(self, objectives, sources, *, question, requirements=(), prior_findings=(),
                 new_source_start=0):
        """Replay an assessment using the source numbers from the current run."""
        research = RESEARCH_BY_SCOPE.get(question) or FIXTURE["research"]["1"]
        passes = research["passes"]
        assessment = next((entry for entry in passes if entry["query"] == self.query),
                          passes[1 if new_source_start else 0])
        numbers = {item["url"]: index for index, item in enumerate(sources, 1)}
        # A simulated outage can shift source numbers, so match by URL before citing.
        findings = [
            Finding(source_id=numbers[item["source_url"]],
                    **{key: value for key, value in item.items() if key != "source_url"})
            for item in assessment["findings"] if item["source_url"] in numbers and item["objective"] in objectives
        ]
        comparisons = [
            Comparison(requirement_id=item["requirement_id"], relation=item["relation"],
                       source_ids=[numbers[url] for url in item["source_urls"]])
            for item in assessment["comparisons"] if all(url in numbers for url in item["source_urls"])
        ]
        return Evaluation(findings=findings, comparisons=comparisons, retry_query=assessment["next_query"] or "")

    @staticmethod
    def report(schema, instruction, *, topics, findings):
        """Make the offline document from evidence actually retained by this demo run."""
        summary = []
        for topic in topics:
            selected = [item for item in findings if item["id"].startswith(f"T{topic['turn']}-")]
            if selected:
                top = next((item for item in selected if item["coverage"] == "covered"), selected[0])
                summary.append({"text": top["claim"], "references": [top["id"]]})
            else:
                summary.append({"text": "No validated finding was recorded for this research question.",
                                "references": [topic["requirements"][0]["id"]]})
        gaps = [item for topic in topics for item in topic["requirements"] if item["coverage"] != "covered"]
        conclusion = ([{"text": "The available evidence leaves parts of the investigation unresolved. "
                                "See the evidence coverage table for details.",
                        "references": [item["id"] for item in gaps[:5]]}] if gaps else summary[:1])
        return schema(title="Cassava Disease Detection: Controlled Images, Field Results, and Leaf Sampling",
                      executive_summary=summary, conclusion=conclusion,
                      key_findings=[item["id"] for item in findings[:10]])

