"""Serves console/web/dist with the real server (ADR 0040 D6 proof). One port.

Usage (from console/web): python e2e/serve.py PORT [--investigator] [--decisions].
Used by playwright.config.ts, locally and in CI (job web-e2e, console-bun.yml).
--investigator adds the token-checked /api/inv routes with the fake model. The token file is written
under HOME (playwright.config.ts sets HOME to a throwaway folder), never under the real home.
--decisions adds the owner decision marks (ADR 0045), in the same folder. It needs --investigator.
"""

import sys
from pathlib import Path

import uvicorn

CONSOLE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(CONSOLE))
from cerberus_app.server import create_app  # noqa: E402

PORT = int(sys.argv[1])
DIST = CONSOLE / "web" / "dist"
INVESTIGATOR = "--investigator" in sys.argv[2:]
DECISIONS = "--decisions" in sys.argv[2:]
if DECISIONS and not INVESTIGATOR:
    sys.exit("Refused: --decisions needs --investigator.")

investigator = None
if INVESTIGATOR:
    # The same path as `make app-investigator`: PYTHONPATH=../agents from console/.
    sys.path.insert(0, str(CONSOLE.parent / "agents"))
    from cerberus_investigator.app import build  # noqa: E402

    investigator = build(decisions=DECISIONS)

app = create_app(port=PORT, dist=DIST, investigator=investigator)
uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
