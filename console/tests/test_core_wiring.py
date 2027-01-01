"""The spend gate in the investigator loop: refusals end the turn, the ledger rows (ADR 0039 D6).

A gated stub (allowlisted, with a passing eval row in a temporary folder) runs through
`loop.run_turn`. Each refusal of `cerberus_core` ends the turn with its fixed text, and the stub
is never called. No real model, AWS or network. The ledger lives in a temporary CERBERUS_AI_HOME,
never in ~/.cerberus.

Needs no FastAPI: the loop and the gate are plain Python. The strict verify step and the app
server target run it; the plain console step ignores it.
"""

import fcntl
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
# ruff: noqa: E402  (the imports below need the agents path)

from cerberus_core import ledger
from cerberus_core.gate import gate
from cerberus_core.masking import mask as masking_mask

from cerberus_investigator import context, loop, prompt
from cerberus_investigator import store as session_files
from cerberus_investigator.adapter import FakeAdapter, ModelTurn

JAN_2027 = datetime(2027, 1, 15, tzinfo=UTC).timestamp()
# A fixed day in 2026-12, the month of the table (ledger.MONTH_CAPS). No test reads the real clock.
DEC_2026 = datetime(2026, 12, 25, 12, tzinfo=UTC).timestamp()
MODEL = "stub-model"
# The worst case of one stub call: (12,000 x 1.0 + 1,024 x 5.0) / 1e6 x 1.1, as micro-dollars up.
WORST_MICRO = ledger.to_micro((12_000 * 1.0 + 1_024 * 5.0) / 1_000_000 * 1.1)


class Inner:
    """An allowlisted stub model. It counts its calls; it raises `exc` when one is set."""

    id = MODEL
    label = "stub model"
    eval_status = "pass"
    cost = "stub cost"
    serial = True

    def __init__(self, answer=None, exc=None):
        self.calls = 0
        self.answer = answer or ModelTurn(text="stub answer", usage=(120, 40))
        self.exc = exc

    def complete(self, system, history, tools, max_output_tokens):
        self.calls += 1
        if self.exc is not None:
            raise self.exc
        return self.answer


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A temporary ai home, set by CERBERUS_AI_HOME. The real ~/.cerberus is never used."""
    path = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_HOME", str(path))
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    return path


def _entry(tmp_path) -> dict:
    """An allowlist entry in the form gate() reads, with a passing eval row file next to it."""
    row = tmp_path / "list" / "row.json"
    row.parent.mkdir(exist_ok=True)
    row.write_text("{}\n", encoding="utf-8")
    return {
        "id": MODEL,
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": row,
        "source_region": "us-east-1",
        "region_reason": "canada_not_confirmed",
    }


def _gated(tmp_path, home, inner, clock=lambda: DEC_2026):
    return gate(inner, {MODEL: _entry(tmp_path)}, fake_type=FakeAdapter, ai_home=home, clock=clock)


def _session(tmp_path, question="why?"):
    files = session_files.Store(tmp_path / "state")
    sid = files.create(MODEL, prompt.PROMPT_SHA256)
    files.append(sid, {"t": "user", "turn": 1, "text": question, "refs": []})
    return files, sid


def _run(files, sid, adapter, turn=1):
    events = []
    outcome = loop.run_turn(files, sid, turn, adapter, events.append)
    return outcome, events


def _rows(home):
    path = home / ledger.LEDGER_NAME
    if not path.exists():
        return []
    lines = path.read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines[1:]]


def _booked_micro(home) -> int:
    return sum(ledger.to_micro(float(row["cost_usd"])) for row in _rows(home))


def _refused(tmp_path, home, reason, inner=None, clock=lambda: DEC_2026):
    """Run one turn through the gate and check the refusal: fixed text, the stub never called."""
    inner = inner or Inner()
    files, sid = _session(tmp_path)
    outcome, _ = _run(files, sid, _gated(tmp_path, home, inner, clock=clock))
    assert outcome == {"type": "turn_failed", "reason": reason, "text": loop.FAILURES[reason]}
    assert inner.calls == 0, f"the stub was called after a {reason} refusal"
    return files, sid


def test_each_refusal_reason_has_a_fixed_text_with_no_digit_or_cost():
    """The texts of the seven refusals: plain English, no amounts and no prompt text."""
    reasons = [
        "ai_off",
        "eval_running",
        "cap_session",
        "cap_turn",
        "cap_day",
        "cap_month",
        "ledger_error",
        "ledger_missing",
    ]
    for reason in reasons:
        text = loop.FAILURES[reason]
        assert text and not any(ch.isdigit() for ch in text) and "$" not in text, reason


def test_the_env_switch_refuses_the_turn(tmp_path, home, monkeypatch):
    monkeypatch.setenv("CERBERUS_AI_OFF", "1")
    _refused(tmp_path, home, "ai_off")
    assert not (home / ledger.LEDGER_NAME).exists(), "no reserve row for a refused call"


def test_a_running_eval_sweep_refuses_the_turn(tmp_path, home):
    """A live sweep holds the lock on ai-spend.jsonl: the turn is refused, the file is not made."""
    home.mkdir(mode=0o700)
    eval_file = home / ledger.EVAL_LEDGER_NAME
    eval_file.write_text("", encoding="utf-8")
    holder = open(eval_file, "a", encoding="utf-8")  # noqa: SIM115 (held open for the test)
    try:
        fcntl.flock(holder.fileno(), fcntl.LOCK_EX)
        _refused(tmp_path, home, "eval_running")
    finally:
        holder.close()
    assert not (home / ledger.LEDGER_NAME).exists()


def test_the_session_cap_refuses_the_turn(tmp_path, home):
    files, sid = _session(tmp_path)
    # Two turns of 0.045 fill the session to 0.09; each turn stays under the 0.06 turn cap.
    for turn in (0, 2):
        ledger.reserve(
            sid, turn, 0.045, DEC_2026, MODEL, "us-east-1", "canada_not_confirmed", ai_home=home
        )
    inner = Inner()
    outcome, _ = _run(files, sid, _gated(tmp_path, home, inner))
    assert outcome["reason"] == "cap_session" and inner.calls == 0


def test_the_turn_cap_refuses_the_turn(tmp_path, home):
    files, sid = _session(tmp_path)
    ledger.reserve(sid, 1, 0.05, DEC_2026, MODEL, "us-east-1", "canada_not_confirmed", ai_home=home)
    inner = Inner()
    outcome, _ = _run(files, sid, _gated(tmp_path, home, inner))
    assert outcome["reason"] == "cap_turn" and inner.calls == 0


def test_the_day_cap_refuses_the_turn(tmp_path, home):
    files, sid = _session(tmp_path)
    # Six sessions fill the day to 0.29; each session stays under the 0.10 session cap.
    for n, usd in enumerate([0.05, 0.05, 0.05, 0.05, 0.05, 0.04]):
        ledger.reserve(
            f"day{n}", 1, usd, DEC_2026, MODEL, "us-east-1", "canada_not_confirmed", ai_home=home
        )
    inner = Inner()
    outcome, _ = _run(files, sid, _gated(tmp_path, home, inner))
    assert outcome["reason"] == "cap_day" and inner.calls == 0


def test_a_month_outside_the_table_refuses_the_turn(tmp_path, home):
    """January 2027 is not in the month table, so it has no room (fail closed)."""
    _refused(tmp_path, home, "cap_month", clock=lambda: JAN_2027)


def test_a_garbled_ledger_refuses_the_turn(tmp_path, home):
    home.mkdir(mode=0o700)
    path = home / ledger.LEDGER_NAME
    path.write_text("not a ledger\n", encoding="utf-8")
    os.chmod(path, int("600", 8))
    _refused(tmp_path, home, "ledger_error")


def test_a_missing_ledger_ends_the_turn_with_the_fixed_text(tmp_path, home):
    """A seal with no ledger (deleted or renamed) ends the turn: the fixed text, no model call."""
    ledger.reserve(
        "earlier", 1, 0.01, DEC_2026, MODEL, "us-east-1", "canada_not_confirmed", ai_home=home
    )
    (home / ledger.LEDGER_NAME).rename(home / "moved.jsonl")
    _refused(tmp_path, home, "ledger_missing")
    assert not (home / ledger.LEDGER_NAME).exists(), "a missing ledger must not be created"


def test_a_successful_call_books_a_reserve_then_a_settle_with_no_text(tmp_path, home):
    inner = Inner()
    files, sid = _session(tmp_path)
    outcome, _ = _run(files, sid, _gated(tmp_path, home, inner))
    assert outcome["type"] == "turn_done" and outcome["text"] == "stub answer"
    assert inner.calls == 1
    rows = _rows(home)
    assert [row["kind"] for row in rows] == ["reserve", "settle"]
    raw = (home / ledger.LEDGER_NAME).read_text(encoding="utf-8")
    assert "stub answer" not in raw and "why?" not in raw


def test_the_usage_of_the_turn_is_the_amount_booked(tmp_path, home):
    """The reserve is the worst case; the settle books the usage the model reported (120, 40)."""
    files, sid = _session(tmp_path)
    _run(files, sid, _gated(tmp_path, home, Inner()))
    expected = ledger.to_micro((120 * 1.0 + 40 * 5.0) / 1_000_000 * 1.1)
    assert _booked_micro(home) == expected
    assert expected < WORST_MICRO


def test_an_adapter_exception_keeps_the_reserve_and_fails_the_turn(tmp_path, home):
    files, sid = _session(tmp_path)
    inner = Inner(exc=RuntimeError("provider text must not reach the turn"))
    outcome, events = _run(files, sid, _gated(tmp_path, home, inner))
    assert outcome["reason"] == "model_unavailable"
    assert "provider text" not in json.dumps(events)
    assert [row["kind"] for row in _rows(home)] == ["reserve"]
    assert _booked_micro(home) == WORST_MICRO


def test_the_fake_runs_the_turn_with_no_gate_keywords(tmp_path, home):
    """The fake is unwrapped: the loop calls it with the four arguments only, and it answers."""
    files, sid = _session(tmp_path)
    outcome, _ = _run(files, sid, FakeAdapter())
    assert outcome["type"] in ("turn_done", "turn_failed")
    assert not (home / ledger.LEDGER_NAME).exists(), "the fake books no spend"


class _SubFake(FakeAdapter):
    """A subclass of the fake is not the exact fake type, so the loop must not call it."""

    calls = 0

    def complete(self, *args, **kwargs):
        self.calls += 1
        raise AssertionError("an ungated subclass of the fake was called")


def test_an_ungated_adapter_is_never_called_by_the_loop(tmp_path):
    """Only a GatedAdapter or the exact FakeAdapter runs. Anything else fails the turn, no call."""
    for index, stub in enumerate((Inner(), _SubFake())):
        files, sid = _session(tmp_path / str(index))
        outcome, _ = _run(files, sid, stub)
        assert outcome == {
            "type": "turn_failed",
            "reason": "model_unavailable",
            "text": loop.FAILURES["model_unavailable"],
        }
        assert stub.calls == 0, f"the loop called {type(stub).__name__}"
        assert [r["t"] for r in files.records(sid)] == ["session", "user", "turn_failed"]


def test_the_context_mask_is_the_core_masking():
    """The investigator masks with cerberus_core: an AWS key, a labelled password and an ARN go.

    The secret shapes are built at run time, so the file holds no secret text.
    """
    key = "AKIA" + "Q" * 8 + "7" * 8  # a fake AWS access key id shape
    arn = "arn:aws:iam::" + "1" * 12 + ":role/ops"
    text = f"key {key} password=" + "hunter" + "2x " + arn
    masked = context.mask(text)
    for leaked in (key, "hunter2x", "arn:aws", "1" * 12):
        assert leaked not in masked, leaked
    assert masked == masking_mask(text)
