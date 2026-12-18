"""Shared research graph. Only the responder commits a completed conversation turn."""
import re
from time import monotonic
from typing import TypedDict
from urllib.parse import urlsplit

import httpx
from langgraph.graph import END, START, StateGraph

from .documents import PdfRetrievalError
from .providers import Evaluation


class State(TypedDict, total=False):
    question: str
    history: list[dict]
    intent: str
    direct_answer: str
    research_context: str
    objectives: list[str]
    requirements: list[dict]
    query: str
    clarification: str
    scope: str
    sources: list[dict]
    errors: dict[str, str]
    attempts: int
    findings: list[dict]
    assessments: list[dict]
    new_source_start: int
    gaps: list[str]
    report: str


def merge_sources(sources, results):
    # Keep existing positions stable because findings cite sources by index.
    """Merge duplicate search results while retaining their source numbers."""
    for result in results:
        for index, old in enumerate(sources):
            doi = result.get("doi")
            if old["url"] == result["url"] or (doi and old.get("doi") == doi):
                if not old["text"] and result["text"]:
                    sources[index] = {**old, **result}
                elif result.get("pdf_url") and not old.get("pdf_url"):
                    sources[index] = {**old, "pdf_url": result["pdf_url"]}
                break
        else:
            sources.append(result)


def quantities(text):
    """Extract numeric values for the claim-to-passage check."""
    normalized = re.sub(r"\s*percent\b|\s*%", "%", text.lower())
    return set(re.findall(r"\b\d+(?:[.,]\d+)*%?", normalized))


def supported(finding, sources):
    # This verifies provenance. Semantic support still needs review.
    """Check that the cited passage and quantities appear in the source."""
    if not 1 <= finding.source_id <= len(sources):
        return False
    source = sources[finding.source_id - 1]
    if finding.page is None:
        text = source["text"]
    else:
        text = next((page["text"] for page in source.get("pdf_passages", [])
                     if page["page"] == finding.page), "")
    return (finding.status != "missing" and bool(finding.claim.strip())
            and bool(finding.passage.strip()) and finding.passage in text
            and quantities(finding.claim) <= quantities(finding.passage)
            and "[" not in finding.claim and "://" not in finding.claim)


def covers_metric(finding):
    # Population shares often appear beside descriptions of farming practices.
    # Require a measured adoption outcome in both the claim and its evidence.
    """Check that adoption findings describe measured adoption."""
    if not re.search(r"\b(?:adoption|uptake) rates?\b", finding.objective, re.I):
        return True
    for text in (finding.claim, finding.passage):
        sentences = re.split(r"(?<=[.!?])\s+", text)
        if not any(re.search(r"\b(adopted|adoption|uptake|adopters|used|using)\b", s, re.I)
                   and re.search(r"\d\s*(%|percent\b|of\s+\d|out of\s+\d)", s, re.I)
                   for s in sentences):
            return False
    return True


def assess_requirements(requirements, findings, comparisons, previous):
    """Combine findings and comparison results into coverage for each requirement."""
    proposed = {item.requirement_id: item for item in comparisons}
    earlier = {item["id"]: item for item in previous}
    assessments = []
    for requirement in requirements:
        key = requirement["id"]
        matches = [item for item in findings if item["requirement_id"] == key]
        source_ids = {item["source_id"] for item in matches}
        coverage = "missing"
        if matches:
            coverage = "covered" if any(item["status"] == "covered" for item in matches) else "partial"
        relation, linked = None, []
        if requirement["comparison"]:
            old = earlier.get(key, {})
            relation, linked = old.get("relation", "unknown"), old.get("source_ids", [])
            candidate = proposed.get(key)
            if candidate:
                cited = set(candidate.source_ids)
                minimum = 2 if candidate.relation in ("conflicting", "incomparable") else 1
                if len(cited) >= minimum and cited <= source_ids and set(linked) <= cited:
                    relation, linked = candidate.relation, sorted(cited)
            if matches and (relation != "comparable" or not any(
                item["status"] == "covered" and item["source_id"] in linked for item in matches
            )):
                coverage = "partial"
        assessments.append({**requirement, "coverage": coverage, "relation": relation,
                            "source_ids": linked})
    return assessments


def route(state):
    """Request another search when gaps remain and the pass limit allows it."""
    if state["gaps"] and state["attempts"] < 2:
        return "researcher"
    return "responder"


def respond(state):
    """Return a direct reply or assemble a brief from retained findings."""
    if state["clarification"]:
        return {"report": state["clarification"]}
    if state.get("intent") in ("CHAT", "CONTEXT_FOLLOWUP"):
        return {"report": state["direct_answer"]}
    findings = state["findings"]
    assessments = state.get("assessments", [])
    by_requirement = {item["id"]: item for item in assessments}
    unresolved = [item for item in assessments if item["comparison"] and item["coverage"] != "covered"]
    references = {}
    pdf_references = {}

    def cited_claim(item):
        """Format a finding and register its source and optional PDF page."""
        number = item["source_id"]
        source = state["sources"][number - 1]
        references[number] = source
        page = item.get("page")
        if page:
            pdf_references[number, page] = source["pdf_url"]
        citation = f"{number}, PDF p. {page}" if page else str(number)
        return f"{item['claim']} [{citation}]"

    lines = ["Research brief", "", "Answer"]
    if unresolved:
        if any(item["relation"] == "conflicting" for item in unresolved):
            lines.append("Comparable studies disagree. The evidence does not establish a clear overall result.")
        else:
            lines.append("The available evidence does not establish a direct comparison.")
    elif not findings:
        lines.append("Insufficient evidence to answer the question.")
    else:
        eligible = [item for item in findings if item["status"] == "covered"
                    and by_requirement.get(item.get("requirement_id"), {}).get("coverage", "covered") == "covered"]
        # The lead uses existing, validated findings and adds no new claims.
        lead = sorted(eligible, key=lambda item: (
            not by_requirement.get(item.get("requirement_id"), {}).get("comparison"),
            not item.get("key_finding"),
        ))
        seen_objectives = set()
        for item in lead:
            if item["objective"] in seen_objectives:
                continue
            lines.append(cited_claim(item))
            seen_objectives.add(item["objective"])
            if len(seen_objectives) == 2:
                break
        if not lead:
            lines.append("The sources offer partial evidence. The findings below describe what they support.")

    shown = set(lines)
    details = []
    for objective in state["objectives"]:
        claims = list(dict.fromkeys(cited_claim(item) for item in findings if item["objective"] == objective))
        claims = [claim for claim in claims if claim not in shown]
        if claims:
            details.extend([f"## {objective}", *(f"- {claim}" for claim in claims)])
    if details:
        lines.extend(["", "Supporting findings", *details])
    if state["gaps"]:
        lines.append("\nInsufficient evidence after two passes:")
        for item in assessments:
            if item["coverage"] == "covered":
                continue
            reason = {
                "conflicting": "Results conflict under comparable conditions",
                "incomparable": "Different methods or conditions prevent a direct comparison",
                "unknown": "Comparable conditions could not be verified",
            }.get(item["relation"], "Missing" if item["coverage"] == "missing" else "Partial")
            citations = " ".join(f"[{number}]" for number in item["source_ids"])
            lines.append(f"- {item['need']} — {reason}" + (f" {citations}" if citations else ""))
        if not assessments:
            lines.append(", ".join(state["gaps"]))
    if state["errors"]:
        lines.extend(["", "Search notes", *state["errors"].values()])
    if references:
        lines.append("\nSources")
    for number, source in sorted(references.items()):
        title = source["title"]
        if title == source["url"]:
            title = urlsplit(source["url"]).hostname
        lines.append(f"[{number}] {title} ({source['kind']}) - {source['url']}")
    for (number, page), url in sorted(pdf_references.items()):
        lines.append(f"[{number}] PDF p. {page} - {url.split('#', 1)[0]}#page={page}")
    return {"report": "\n".join(lines)}


def build_graph(provider, saver, trace=print, emit=None):
    """Compile the research workflow with a conversation checkpointer."""
    def event(kind, **fields):
        """Publish a workflow event when an event sink is available."""
        if emit:
            emit(kind, **fields)

    def planner(state):
        """Resolve the current request and initialize its research state."""
        trace("[Planner] Resolving question")
        history = state.get("history", [])
        plan = provider.plan(state["question"], history)
        intent = getattr(plan, "intent", "CLARIFY" if plan.clarification else "RESEARCH")
        if history and history[-1].get("clarification"):
            # The reply uses the task's one clarification, even if the model asks again.
            original = history[-1]["question"]
            context = f"{original} — {state['question']}"
            changes = {"clarification": "", "scope": plan.scope if not plan.clarification and plan.scope else context}
            if not plan.objectives or not plan.query.strip():
                changes.update(objectives=[original], query=f"{original[:220]} {state['question'][:130]}")
            plan = plan.model_copy(update=changes)
            intent = "RESEARCH"
        trace(f"Intent: {intent}")
        if intent == "RESEARCH" and (not plan.objectives or not plan.query.strip()):
            raise ValueError("Incomplete plan")
        if plan.objectives:
            if plan.scope:
                trace(f"Scope: {plan.scope}")
            trace("Objectives: " + " | ".join(plan.objectives))
        requirements = []
        for objective in dict.fromkeys(plan.objectives):
            seen = set()
            for item in plan.requirements:
                if item.objective != objective or not item.need.strip() or item.need in seen:
                    continue
                seen.add(item.need)
                requirements.append({"id": f"R{len(requirements)+1}", **item.model_dump()})
                if len(seen) == 3:
                    break
            if not seen:
                requirements.append({"id": f"R{len(requirements)+1}", "objective": objective,
                                     "need": objective, "comparison": False})
        return {**plan.model_dump(exclude={"intent", "answer"}), "intent": intent,
                "direct_answer": getattr(plan, "answer", "").strip(), "attempts": 0, "sources": [], "findings": [],
                "requirements": requirements, "assessments": [], "new_source_start": 0,
                "errors": {}, "gaps": [], "report": ""}

    def researcher(state):
        """Collect sources for this pass and try eligible PDFs on the second pass."""
        attempts = state["attempts"] + 1
        trace(f"[Researcher] Pass {attempts}/2 - {state['query']}")
        sources = state["sources"].copy()
        errors = state["errors"].copy()
        for name, search in provider.tools.items():
            event("tool_started", tool=name, query=state["query"])
            start = monotonic()
            try:
                results = search(state["query"])
                merge_sources(sources, results)
                # The trace retains earlier failures. Report only unresolved ones.
                errors.pop(name, None)
                outcome = f"{len(results)} results"
            except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, AttributeError) as exc:
                outcome = type(exc).__name__
                if isinstance(exc, httpx.HTTPStatusError):
                    outcome = f"HTTP {exc.response.status_code}"
                errors[name] = f"{name} unavailable ({outcome})"
            duration = round(monotonic() - start, 3)
            event("tool_failed" if name in errors else "tool_completed",
                  tool=name, query=state["query"], duration=duration, outcome=outcome,
                  count=None if name in errors else len(results))
            trace(f"  {name}: {outcome} in {duration:.2f}s")
        read_pdf = getattr(provider, "pdf_passages", None)
        if attempts == 2 and read_pdf:
            needs = " ".join(item["need"] for item in state.get("assessments", [])
                             if item["coverage"] != "covered")
            terms = set(re.findall(r"\w{4,}", (state["query"] + " " + needs).lower()))
            ranked = []
            for index, source in enumerate(sources):
                if source.get("pdf_url"):
                    words = re.findall(r"\w{4,}", (source["title"] + " " + source["text"]).lower())
                    score = len(terms.intersection(words))
                    if score:
                        ranked.append((-score, index))
            for _, index in sorted(ranked)[:2]:
                source = sources[index]
                name = f"PDF [{index+1}]"
                event("tool_started", tool=name, query=source["title"])
                start = monotonic()
                try:
                    pages = read_pdf(source["pdf_url"], terms)
                    if pages:
                        sources[index] = {**source, "pdf_passages": pages}
                    outcome = f"{len(pages)} passages" if pages else "No relevant text · using available sources"
                    status, count = "tool_completed", len(pages)
                except (httpx.HTTPError, TimeoutError, ValueError, KeyError) as exc:
                    status, count = "tool_failed", None
                    if isinstance(exc, PdfRetrievalError):
                        reason = str(exc)
                    elif isinstance(exc, httpx.HTTPStatusError):
                        reason = f"HTTP {exc.response.status_code}"
                    elif isinstance(exc, (httpx.TimeoutException, TimeoutError)):
                        reason = "PDF request timed out"
                    else:
                        reason = type(exc).__name__
                    outcome = f"{reason} · using available sources"
                duration = round(monotonic() - start, 3)
                event(status, tool=name, query=source["title"], duration=duration, outcome=outcome, count=count)
                trace(f"  {name}: {outcome} in {duration:.2f}s")
        return {"sources": sources, "attempts": attempts, "errors": errors,
                "new_source_start": len(state["sources"])}

    def evaluator(state):
        """Validate findings against their sources and reassess remaining gaps."""
        trace("[Evaluator] Checking evidence")
        sources = state["sources"]
        objectives = state["objectives"]
        requirements = state.get("requirements") or [
            {"id": f"R{index}", "objective": objective, "need": objective, "comparison": False}
            for index, objective in enumerate(objectives, 1)
        ]
        by_id = {item["id"]: item for item in requirements}
        findings = []
        evidence_keys = {}
        for saved in state.get("findings", []):
            item = dict(saved)
            if not item.get("requirement_id"):
                item["requirement_id"] = next(req["id"] for req in requirements
                                              if req["objective"] == item["objective"])
            evidence_keys[(item["requirement_id"], item["source_id"], item.get("page"), item["passage"])] = len(findings)
            findings.append(item)
        if any(source["text"] or source.get("pdf_passages") for source in sources):
            result = provider.evaluate(
                objectives, sources, question=state.get("scope") or state["question"],
                requirements=requirements, prior_findings=findings,
                new_source_start=state.get("new_source_start", 0),
            )
        else:
            result = Evaluation(findings=[], retry_query="")
        for item in result.findings:
            if item.objective not in objectives or not supported(item, sources):
                continue
            candidates = [req for req in requirements if req["objective"] == item.objective]
            requirement = by_id.get(item.requirement_id)
            if not item.requirement_id and len(candidates) == 1 and not candidates[0]["comparison"]:
                requirement = candidates[0]
            if not requirement or requirement["objective"] != item.objective:
                continue
            finding = item.model_dump()
            finding["requirement_id"] = requirement["id"]
            if not covers_metric(item.model_copy(update={"objective": item.objective + " " + requirement["need"]})):
                finding["status"] = "partial"
            fingerprint = (requirement["id"], item.source_id, item.page, item.passage)
            # Keep earlier evidence if the new pass assigns a different claim to the same passage.
            if fingerprint not in evidence_keys:
                evidence_keys[fingerprint] = len(findings)
                findings.append(finding)
            elif finding["claim"] == findings[evidence_keys[fingerprint]]["claim"]:
                findings[evidence_keys[fingerprint]] = finding
        assessments = assess_requirements(requirements, findings, result.comparisons, state.get("assessments", []))
        missing = [item for item in assessments if item["coverage"] != "covered"]
        gaps = list(dict.fromkeys(item["objective"] for item in missing))
        for objective in objectives:
            statuses = {item["coverage"] for item in assessments if item["objective"] == objective}
            status = "covered" if statuses == {"covered"} else "missing" if statuses == {"missing"} else "partial"
            trace(f"  {objective}: {status}")
        query = result.retry_query.strip() or " ".join(item["need"] for item in missing)[:350]
        return {"findings": findings, "gaps": gaps, "query": query, "assessments": assessments}

    def responder(state):
        """Write the response and append the completed turn to history."""
        trace("[Responder]")
        response = respond(state)
        turn = {"question": state["question"], "answer": response["report"],
                "clarification": bool(state["clarification"]),
                "intent": state.get("intent", "CLARIFY" if state["clarification"] else "RESEARCH")}
        return {**response, "history": state.get("history", []) + [turn]}

    def observed(node):
        """Wrap a node so clients can track its execution."""
        def execute(state: State):
            """Run the node and emit its outcome for the workflow view."""
            event("node_started", node=node.__name__)
            try:
                update = node(state)
            except Exception as exc:
                event("node_failed", error=type(exc).__name__)
                raise
            event("node_completed", output={k: v for k, v in update.items() if k != "history"})
            return update
        return execute

    def select_route(state):
        """Publish the evaluator's routing decision before continuing."""
        target = route(state)
        trace("Route -> " + target)
        event("route_selected", target=target, gaps=state["gaps"])
        return target

    def after_plan(state):
        # Direct replies still go through the responder so the turn is saved.
        """Send research plans to retrieval and direct replies to the responder."""
        target = "researcher" if state["intent"] == "RESEARCH" else "responder"
        event("route_selected", target=target)
        return target

    graph = StateGraph(State)
    for node in (planner, researcher, evaluator, responder):
        graph.add_node(node.__name__, observed(node))
    graph.add_edge(START, "planner")
    graph.add_conditional_edges("planner", after_plan)
    graph.add_edge("researcher", "evaluator")
    graph.add_conditional_edges("evaluator", select_route)
    graph.add_edge("responder", END)
    return graph.compile(checkpointer=saver)
