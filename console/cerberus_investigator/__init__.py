"""Cerberus Console Investigator: the local server core (ADR 0039, step 21.11a).

Fake model adapter only. No AWS, no boto3, no network client. `cerberus_app` imports this
package only when it starts with `--investigator`. Until the masking of step 21.11b is merged,
type synthetic text only (ADR 0041 D6).
"""
