"""Recorded data for the local app (ADR 0037; step 21.2). Read only, no AWS, no network.

Loads observability/showcase/explorer.json and runs the same fail-closed gate the explorer
builder uses (cerberus_landing.explorer.gate). Data that fails the gate stops the server:
there is no repair and no partial load. The id allowlists come from the loaded data, never
from a request.
"""

import json
from dataclasses import dataclass
from pathlib import Path

from cerberus_landing import explorer

DEFAULT_PATH = explorer.DEFAULT_OUT / explorer.FILE


class DataError(Exception):
    """The recorded data is missing, too big, not JSON, or fails the gate. Names no value."""


def _no_constant(_name):
    raise ValueError("not finite")


@dataclass(frozen=True)
class Data:
    labels: dict
    runs: tuple
    details: dict  # run id -> detail; ids come from the loaded runs only
    windows: dict  # window id -> E1 replay window
    replay_meta: dict
    generated_at: str
    generated_from: tuple = ()  # {path, sha} entries, sorted by path, as gated

    def runs_body(self) -> dict:
        windows = [
            {k: w[k] for k in ("id", "from", "to", "truth", "status")}
            for w in self.windows.values()
        ]
        return {
            "ok": True,
            "generated_at": self.generated_at,
            "generated_from": list(self.generated_from),
            "labels": self.labels,
            "runs": list(self.runs),
            "replay": {**self.replay_meta, "windows": windows},
        }


def load(path: Path = DEFAULT_PATH) -> Data:
    try:
        raw = Path(path).read_bytes()
        if len(raw) > explorer.MAX_FILE_BYTES:
            raise DataError("the recorded data is over its size cap")
        doc = json.loads(raw, parse_constant=_no_constant)
        explorer.gate(doc, explorer._account_id())
        runs = tuple(doc["runs"])
        run_ids = {r["id"] for r in runs}
        details = {k: v for k, v in doc["detail"].items() if k in run_ids}
        windows = {w["id"]: w for w in doc["replay"]["windows"]}
        meta = {k: doc["replay"][k] for k in ("label", "persona_label", "source_label")}
        sources = tuple(sorted(doc["generated_from"], key=lambda g: g["path"]))
        return Data(doc["labels"], runs, details, windows, meta, doc["generated_at"], sources)
    except DataError:
        raise
    except Exception as exc:  # fail closed: the type name only, never the message
        raise DataError(f"the recorded data could not be loaded ({type(exc).__name__})") from None
