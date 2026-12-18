import json
from pathlib import Path
from tempfile import TemporaryDirectory

from langgraph.checkpoint.sqlite import SqliteSaver

from backend import api
from backend.demo import QUESTIONS

output = Path("frontend/src/demo-playback.json")
steps = []
reports = {}
with TemporaryDirectory() as directory:
    api.DATABASE = str(Path(directory) / "demo.sqlite")
    for index, question in enumerate(QUESTIONS):
        request = api.ResearchRequest(question=question, thread_id="recorded-demo")
        run = api.Run(request)
        api.active.add(run.thread)
        run.execute(request)
        assert run.events[-1]["type"] == "run_completed"
        with SqliteSaver.from_conn_string(api.DATABASE) as saver:
            checkpoint = saver.get_tuple({"configurable": {"thread_id": run.thread}})
            evidence = api.saved_evidence(saver, checkpoint, index)
        steps.append({"events": run.events, "evidence": evidence})
        reports[index + 1] = api.conversation_report(api.ReportRequest(turn_count=index + 1), "demo", "recorded-demo")
output.write_text(json.dumps({"steps": steps, "reports": reports}, ensure_ascii=True, separators=(",", ":")) + "\n",
                  encoding="utf-8")
