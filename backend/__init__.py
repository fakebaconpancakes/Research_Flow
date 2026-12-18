"""Shared paths for the web API and CLI."""
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATABASE_PATH = PROJECT_ROOT / "researchflow.sqlite"
