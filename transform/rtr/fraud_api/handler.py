"""Kelvora scoring API Lambda handler (ADR 0032 Decision 7), rules r1.

HTTP API payload format 2.0. Stateless: the snapshot loads once at import. The
response holds the end_to_end_id, the score, the decision, the reason codes, the
rules version and the snapshot id, and nothing else from the request. The log line
holds counts and codes only, never an account or an id value. No secret, no env
variable except an optional SNAPSHOT_PATH (and a test-only load switch).
"""

import base64
import json
import os
import time

import rules

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load():
    """Fail closed: a missing or corrupt snapshot raises at Init, so a deployment
    without a snapshot fails visibly instead of allowing every payment."""
    path = os.environ.get("SNAPSHOT_PATH") or os.path.join(_HERE, "snapshot.json.gz")
    return rules.load_snapshot(path)


# Test-only switch: the unit tests set it (tests/conftest.py) and inject a snapshot.
SNAPSHOT = None if os.environ.get("SCORING_API_TEST_NO_LOAD") == "1" else _load()


def _reply(status, body):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, separators=(",", ":")),
    }


def _bad(fields):
    print(json.dumps({"event": "bad_request", "fields": fields}, separators=(",", ":")))
    return _reply(400, {"error": "invalid_request", "fields": fields})


def handler(event, context):
    t0 = time.perf_counter()
    raw = event.get("body") if isinstance(event, dict) else None
    if isinstance(raw, str) and event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return _bad(["body"])
    try:
        obj = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        return _bad(["body"])
    req, bad = rules.validate(obj)
    if req is None:
        return _bad(bad)
    total, reasons = rules.score(req, SNAPSHOT)
    decision = rules.decision_of(total)
    print(
        json.dumps(
            {
                "event": "score",
                "score": total,
                "decision": decision,
                "reasons": reasons,
                "rules_version": rules.RULES_VERSION,
                "snapshot_id": SNAPSHOT.snapshot_id,
                "handler_us": int((time.perf_counter() - t0) * 1_000_000),
            },
            separators=(",", ":"),
        )
    )
    return _reply(
        200,
        {
            "end_to_end_id": req["end_to_end_id"],
            "score": total,
            "decision": decision,
            "reasons": reasons,
            "rules_version": rules.RULES_VERSION,
            "snapshot_id": SNAPSHOT.snapshot_id,
        },
    )
