"""The gate between the investigator and a model (ADR 0039 D5 and D6, plan 20.2). Stdlib only.

`gate(adapter, allowlist, fake_type=...)`:
- an adapter of exactly the fake type (`type(adapter) is fake_type`) is returned unchanged;
- any other adapter needs an allowlist entry for its `id` with eval_status "pass", set prices,
  and an eval row file that exists. Otherwise GateRefused.

The result of a non-fake adapter is a GatedAdapter. Its `complete()` runs, in this order:
the kill switch, the eval lock, the reserve of the worst case, the call, then the settle.
A call that raises or is cancelled never settles, so its reserve stays booked. A settle is
capped at SETTLE_CAP_FACTOR times the worst case of its call, so a hostile usage cannot brick
the ledger.

A settle that the ledger refuses after the model returned does NOT raise: the caller gets the
model's turn, the reserve stays booked (no cap is weakened), and the next call refuses with
ledger_error. No text is logged.

A settle books at least a floor. The floor is the estimated input (the characters of the system
text and of the JSON history, over 4) at the input price, plus the premium, and never above the
worst case. The floor guards against an adapter that under-reports. It is not a billing source:
the real adapter must report the provider usage. A usage that is missing or unusable books the
worst case.
"""

import json
import logging
import math
import re
import time
from pathlib import Path

from . import killswitch, ledger
from .errors import CallRefused, GateRefused

log = logging.getLogger(__name__)

__all__ = [
    "INPUT_TOKENS",
    "CallRefused",
    "GateRefused",
    "GatedAdapter",
    "gate",
    "load_allowlist",
    "worst_case_usd",
]

INPUT_TOKENS = 12_000  # the input of one model call, by estimate (ADR 0039 D4)
PRICE_MAX = 1000.0  # USD per million tokens; a higher price is taken as a typo, so no entry
PREMIUM_MAX = 1.0  # the extra on the cost: 0 to 100 percent
SETTLE_CAP_FACTOR = 2  # a settle books at most this many times the worst case of its call
MAX_OUTPUT_TOKENS_LIMIT = 10**6  # the largest max_output_tokens one call may ask for; more refuses
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}")


def _price(value):
    """None (unset) or a finite price above 0 and at most PRICE_MAX. Anything else rejects."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise ValueError("price")
    if not math.isfinite(value) or not 0 < value <= PRICE_MAX:
        raise ValueError("price")
    return float(value)


def _premium(value):
    """None (unset) or a finite premium from 0 to PREMIUM_MAX. Anything else rejects."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise ValueError("premium")
    if not math.isfinite(value) or not 0 <= value <= PREMIUM_MAX:
        raise ValueError("premium")
    return float(value)


def _entry(raw, base: Path):
    """One checked allowlist entry, or None when the entry is not valid."""
    if not isinstance(raw, dict):
        return None
    try:
        model_id = raw["id"]
        if not isinstance(model_id, str) or not _ID.fullmatch(model_id):
            return None
        profile = raw.get("profile_id")
        if profile is not None and not isinstance(profile, str):
            return None
        eval_status = raw["eval_status"]
        if not isinstance(eval_status, str):
            return None
        row_name = raw["eval_row"]
        if not isinstance(row_name, str) or not row_name:
            return None
        row = (base / row_name).resolve()
        if not row.is_relative_to(base.resolve()) or not row.is_file():
            return None
        region = raw.get("source_region", "unset")
        reason = raw.get("region_reason", "unset")
        if not isinstance(region, str) or not isinstance(reason, str):
            return None
        return {
            "id": model_id,
            "profile_id": profile,
            "price_in": _price(raw["price_in"]),
            "price_out": _price(raw["price_out"]),
            "premium": _premium(raw["premium"]),
            "eval_status": eval_status,
            "eval_row": row,
            "source_region": region,
            "region_reason": reason,
        }
    except (KeyError, ValueError, OSError, OverflowError):
        return None


def load_allowlist(path) -> dict:
    """id -> entry for each valid entry. A missing or bad file is left out.

    An id that appears twice in the raw rows, valid or not, drops every row with that id.
    """
    path = Path(path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return {}
    models = data.get("models") if isinstance(data, dict) else None
    if not isinstance(models, list):
        return {}
    counts = {}
    for raw in models:
        if isinstance(raw, dict) and isinstance(raw.get("id"), str):
            counts[raw["id"]] = counts.get(raw["id"], 0) + 1
    entries = {}
    for raw in models:
        entry = _entry(raw, path.parent)
        if entry is not None:
            entries[entry["id"]] = entry
    return {key: value for key, value in entries.items() if counts.get(key) == 1}


def _cost_usd(entry, tokens_in: int, tokens_out: int) -> float:
    base = (tokens_in * entry["price_in"] + tokens_out * entry["price_out"]) / 1_000_000
    return base * (1 + entry["premium"])


def worst_case_usd(entry, max_output_tokens, input_tokens=INPUT_TOKENS) -> float:
    """The most one call can cost: the input estimate and the output limit, at the prices."""
    return _cost_usd(entry, input_tokens, max_output_tokens)


def _whole(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


class GatedAdapter:
    """A non-fake adapter behind the spend checks. Attributes are delegated, except eval_status."""

    def __init__(
        self,
        inner,
        entry,
        *,
        ai_home=None,
        clock=time.time,
        input_tokens=INPUT_TOKENS,
        caps=ledger.CONSOLE_CAPS,
    ):
        self._inner = inner
        self._entry = entry
        self._ai_home = ai_home
        self._clock = clock
        self._input_tokens = input_tokens
        self._caps = caps  # the console set; only the eval route passes ledger.EVAL_CAPS
        self._calls = 0
        self._settle_failed = False  # set when a settle is refused; the next reserve refuses

    @property
    def id(self):
        return self._inner.id

    @property
    def label(self):
        return self._inner.label

    @property
    def eval_status(self):
        return self._entry["eval_status"]

    @property
    def cost(self):
        return self._inner.cost

    @property
    def serial(self):
        return self._inner.serial

    def _floor_usd(self, system, history, worst) -> float:
        """The cost of the estimated input at the input price, never above `worst`.

        The estimate is the characters of the system text and of the JSON history, over 4. A
        history that cannot be read as JSON gives the worst case as the floor.
        """
        try:
            chars = len(system) + len(json.dumps(history, default=str))
        except (TypeError, ValueError, RecursionError):
            return worst
        return min(_cost_usd(self._entry, math.ceil(chars / 4), 0), worst)

    def _actual_usd(self, usage, worst, floor):
        """The settle amount: the usage cost, at least `floor`, at most the cap times `worst`.

        Anything not usable, or too big to price, returns None: the settle books the worst case.
        """
        try:
            tokens_in, tokens_out = usage
        except (TypeError, ValueError):
            return None
        if not (_whole(tokens_in) and _whole(tokens_out)):
            return None
        try:
            cost = _cost_usd(self._entry, tokens_in, tokens_out)
        except (OverflowError, ValueError):
            return None
        return min(max(cost, floor), worst * SETTLE_CAP_FACTOR)

    def complete(self, system, history, tools, max_output_tokens, *, session="default", turn=None):
        """One gated model call. Raises CallRefused before any call when a check fails."""
        if killswitch.off(ai_home=self._ai_home):
            raise CallRefused("ai_off")
        if ledger.eval_lock_held(self._ai_home):
            raise CallRefused("eval_running")
        if not _whole(max_output_tokens) or max_output_tokens > MAX_OUTPUT_TOKENS_LIMIT:
            raise CallRefused("ledger_error")
        try:
            worst = worst_case_usd(self._entry, max_output_tokens, self._input_tokens)
        except (OverflowError, ValueError) as exc:
            raise CallRefused("ledger_error") from exc
        if self._settle_failed:
            raise CallRefused("ledger_error")  # a settle was refused: the ledger is not trusted
        floor = self._floor_usd(system, history, worst)
        self._calls += 1
        turn_no = self._calls if turn is None else turn
        res = ledger.reserve(
            session,
            turn_no,
            worst,
            self._clock(),
            self._entry["id"],
            self._entry["source_region"],
            self._entry["region_reason"],
            ai_home=self._ai_home,
            caps=self._caps,
        )
        # No try here: an exception or a cancel skips the settle, and the reserve stays booked.
        answer = self._inner.complete(system, history, tools, max_output_tokens)
        self._settle(res, answer, worst, floor)
        return answer

    def _settle(self, res, answer, worst, floor) -> None:
        """Book the usage of a normal return. A refused settle is recorded, not raised.

        A usage that raises (a property or an iterator that fails) books the worst case, and no
        raw exception leaves the gate. MemoryError and RecursionError still propagate.
        """
        try:
            amount = self._actual_usd(getattr(answer, "usage", None), worst, floor)
        except (MemoryError, RecursionError):
            raise
        except Exception as exc:
            # the type only, never the message
            log.warning("usage unusable: %s", type(exc).__name__)
            amount = None  # the worst case stays booked
        try:
            ledger.settle(res, amount)
        except CallRefused as exc:
            self._settle_failed = True  # the reserve stays booked; the next reserve refuses
            log.warning("settle refused: %s", exc.reason)


def gate(
    adapter,
    allowlist,
    *,
    fake_type,
    ai_home=None,
    clock=time.time,
    input_tokens=INPUT_TOKENS,
    caps=ledger.CONSOLE_CAPS,
):
    """The adapter to use: unchanged for the fake type, else a GatedAdapter. Else GateRefused."""
    if type(adapter) is fake_type:
        return adapter
    adapter_id = getattr(adapter, "id", None)
    entry = allowlist.get(adapter_id) if isinstance(adapter_id, str) else None
    if entry is None:
        raise GateRefused("no allowlist entry for this adapter")
    if entry["eval_status"] != "pass":
        raise GateRefused("the eval row of this adapter has not passed")
    if entry["price_in"] is None or entry["price_out"] is None or entry["premium"] is None:
        raise GateRefused("the price of this adapter is unset")
    if not entry["eval_row"].is_file():
        raise GateRefused("the eval row file of this adapter is missing")
    return GatedAdapter(
        adapter, entry, ai_home=ai_home, clock=clock, input_tokens=input_tokens, caps=caps
    )
