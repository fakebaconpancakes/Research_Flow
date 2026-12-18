# ResearchFlow

ResearchFlow runs a LangGraph research workflow and shows how its findings connect to source passages. Demo mode replays a recorded walkthrough without API keys. Live mode searches for new evidence.

Demo Link: https://researchflow-bice.vercel.app/ (Note: This is a demo website with a fixed output and input)

## Set up and run

Use Python 3.13 and Node.js 20.19 or newer in the 20.x series, or Node.js 22.12 or newer. Open a terminal in the project directory containing `requirements.txt` and `package.json`.

**Windows PowerShell**

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd ci
npm.cmd run dev
```

**macOS or Linux**

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run dev
```

Open the URL printed by Vite, usually http://127.0.0.1:5173/. The same command starts the FastAPI backend on port 8000. Keep that port free before starting the app. Press **Ctrl+C** in the terminal to stop it.

## Try the offline demo

Leave the app in **Demo mode**.

1. Run **Compare lab and field studies**. Open **Evidence → Research History** to see the targeted second search and the gaps that remain.
2. Choose **Explain the existing evidence**. The answer uses the saved findings without a new search.
3. Run **Find the original Nuru study** in the same conversation. Open **Report → Build demo report** to create a printable document.

The tool timeout option lets you see how the workflow handles unavailable results.

## Enable Live mode

Copy the environment template from the project directory.

```powershell
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env`. If you already have a `.env` file, edit that file directly.

| Variable | What to enter |
| --- | --- |
| `DEEPSEEK_API_KEY` | Required for planning, evidence evaluation, and report generation. |
| `TAVILY_API_KEY` | Required for web search. |
| `OPENALEX_API_KEY` | Optional key for academic search. |
| `DEEPSEEK_MODEL` | Defaults to `deepseek-flash`. |

After saving `.env`, restart the dev command so the backend loads the keys. In the browser, select **Live mode** and enter a research question. Reopen saved Live conversations through **Chat History**. Conversations and evidence are stored locally in `researchflow.sqlite`.

## Project layout

- `backend/` contains the FastAPI server, LangGraph workflow, CLI, and recorded demo.
- `frontend/` contains the React app and the development launcher.
- `tests/` contains the local test suite.
- `docs/` contains project documents and reference files.

Run commands from the project root. To use the terminal demo, run `python -m backend.cli --demo` with the project virtual environment active. To run the local tests, use `python -m unittest discover -s tests`. Both the web app and CLI use the root `researchflow.sqlite` by default.

## Vercel demo

Import this repository into Vercel with the repository root as the project root. The checked-in Vercel configuration builds the recorded browser demo into `frontend/dist`. It requires no backend or API keys. The demo session resets when the page reloads.

To rebuild the recording after changing the Python demo, run `python -m scripts.record_demo` from the repository root with the project virtual environment active, then run `npm run build:demo`.
