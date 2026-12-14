"""Cerberus Console Investigator: the local server core (ADR 0039, step 21.11a).

Fake model adapter only. No model or AWS call from the agent loop, and no network client. The
only AWS path is the owner-run live status view (`--live --investigator`, ADR 0041 D3): a reader
passed in by `cerberus_app`, shown and never stored or sent to a model. `cerberus_app` imports
this package only when it starts with `--investigator`. Text is masked and bounded before it is
stored or sent (step 21.11b, `context`).
"""
