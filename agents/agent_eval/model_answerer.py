"""The model answerer (plan 14.3b-3): the answerer interface on top of a Converse client.

    answer(review_obj, case) -> {"claims": [...]}

One model call per case per repeat. The reply must be JSON claims only. Anything else raises
ModelError: it is recorded as an error for that case and the scorer never counts it as a pass.
Beyond `check_answer`, each rule must be in RULES and each evidence id must look like `e<digits>`.
Only the parsed, normalised claims are kept. The raw reply is never stored here.
"""

import json
import re

from cerberus_agents import review as review_core

from . import score
from .prompt import SYSTEM_PROMPT, build_user_prompt

ID_RE = re.compile(r"e\d{1,6}")
MAX_CLAIMS = 50
MAX_IDS = 50
MAX_STEP = 64


class ModelError(ValueError):
    """The reply is not acceptable claims. The text is fixed and never echoes the reply."""


def _no_constant(_name):
    raise ValueError("not finite")


def parse_claims(text):
    """The claims object of a reply, normalised, or ModelError."""
    if not isinstance(text, str) or not text.strip():
        raise ModelError("empty reply")
    try:
        answer = json.loads(text, parse_constant=_no_constant)
    except ValueError as exc:  # includes JSONDecodeError
        raise ModelError("the reply is not JSON") from exc
    try:
        claims = score.check_answer(answer, "reply")
    except score.ScoreError as exc:
        raise ModelError("the reply is not a valid claims object") from exc
    if len(claims) > MAX_CLAIMS:
        raise ModelError("too many claims")
    clean = []
    for claim in claims:
        if claim["rule"] not in review_core.RULES:
            raise ModelError("a claim names an unknown rule")
        ids = claim["evidence"]
        if len(ids) > MAX_IDS or not all(ID_RE.fullmatch(i) for i in ids):
            raise ModelError("a claim cites a malformed evidence id")
        item = {"rule": claim["rule"], "evidence": list(ids)}
        if "step" in claim:
            if len(claim["step"]) > MAX_STEP:
                raise ModelError("a step is too long")
            item["step"] = claim["step"]
        clean.append(item)
    return {"claims": clean}


class ModelAnswerer:
    """Callable answerer. `last_usage` holds (input, output) tokens of the last call."""

    def __init__(self, client):
        self._client = client
        self.last_usage = None

    def __call__(self, review_obj, case):
        text, tokens_in, tokens_out = self._client.complete(
            SYSTEM_PROMPT, build_user_prompt(review_obj)
        )
        self.last_usage = (tokens_in, tokens_out)
        return parse_claims(text)
