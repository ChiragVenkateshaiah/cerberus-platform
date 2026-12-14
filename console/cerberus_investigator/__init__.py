"""Cerberus Console Investigator: the local server core (ADR 0039, step 21.11a).

Fake model adapter only. No AWS, no boto3, no network client. `cerberus_app` imports this
package only when it starts with `--investigator`. Text is masked and bounded before it is
stored or sent (step 21.11b, `context`).
"""
