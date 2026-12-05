"""Stub of the Kelvora fraud API (ADR 0032 Decision 7).

It returns a fixed JSON and reads nothing. The rules and the per-debtor profile
snapshot come in a later task (18.7). No secret, no environment variable.
"""

import json


def handler(event, context):
    return {
        "statusCode": 200,
        "headers": {"content-type": "application/json"},
        "body": json.dumps({"decision": "allow", "score": 0, "stub": True}),
    }
