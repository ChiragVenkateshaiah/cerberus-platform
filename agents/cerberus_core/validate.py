"""The citation validator (ADR 0039 D4, D7). Pure, stdlib only.

A claim is a mapping with `text` (a str) and `cites` (a list of evidence ids). A claim is kept
only when it cites at least one id and every cite is an evidence id. Anything else is dropped.
"""

from collections.abc import Iterable, Mapping


def _valid(claim, ids: set[str]) -> bool:
    if not isinstance(claim, Mapping) or not isinstance(claim.get("text"), str):
        return False
    cites = claim.get("cites")
    if not isinstance(cites, list | tuple) or not cites:
        return False
    return all(isinstance(cite, str) and cite in ids for cite in cites)


def validate_claims(claims: Iterable, evidence_ids: Iterable[str]) -> tuple[list, list]:
    """(kept, dropped), both in the input order. The inputs are not changed."""
    ids = set(evidence_ids)
    kept, dropped = [], []
    for claim in claims:
        (kept if _valid(claim, ids) else dropped).append(claim)
    return kept, dropped
