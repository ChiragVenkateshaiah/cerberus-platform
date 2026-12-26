"""The gate of cerberus_core: the fake type, the allowlist, the order of checks and the settle."""

import fcntl
import json
import os
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from cerberus_core import gate as gate_mod
from cerberus_core import ledger
from cerberus_core.errors import CALL_REASONS
from cerberus_core.gate import CallRefused, GatedAdapter, GateRefused, gate, load_allowlist

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()
JAN_2027 = datetime(2027, 1, 15, tzinfo=UTC).timestamp()


@dataclass
class Turn:
    text: str = ""
    usage: object = None


class FakeModel:
    """Stands in for the fake adapter type: the gate compares the exact type."""

    id = "fake"
    label = "fake"
    eval_status = "not-a-model"
    cost = "none"
    serial = False

    def complete(self, system, history, tools, max_output_tokens):
        return Turn(text="scripted")


class Stub:
    """A model stub with a call counter. `usage` is what it reports; `exc` is raised if set."""

    def __init__(self, model_id="model-a", usage=(1000, 200), exc=None, on_call=None):
        self.id = model_id
        self.label = "stub model"
        self.cost = "stub cost"
        self.serial = True
        self.usage = usage
        self.exc = exc
        self.on_call = on_call
        self.calls = 0

    def complete(self, system, history, tools, max_output_tokens):
        self.calls += 1
        if self.on_call is not None:
            self.on_call()
        if self.exc is not None:
            raise self.exc
        return Turn(text="reply", usage=self.usage)


class Cancelled(BaseException):
    """Stands in for a task cancel: a BaseException that is not an Exception."""


@pytest.fixture
def home(tmp_path, monkeypatch):
    path = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_HOME", str(path))
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    return path


def _allowlist(tmp_path, overrides=None, row=True, model_id="model-a"):
    base = tmp_path / "list"
    base.mkdir(exist_ok=True)
    if row:
        (base / "row.json").write_text("{}")
    entry = {
        "id": model_id,
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": "row.json",
    }
    entry.update(overrides or {})
    path = base / "allowlist.json"
    path.write_text(json.dumps({"models": [entry]}))
    return path


def _gate(model, allowlist_path, home, clock=lambda: NOW, caps=ledger.CONSOLE_CAPS):
    return gate(
        model,
        load_allowlist(allowlist_path),
        fake_type=FakeModel,
        ai_home=home,
        clock=clock,
        caps=caps,
    )


def _rows(home):
    path = home / ledger.LEDGER_NAME
    if not path.exists():
        return []
    lines = path.read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines[1:]]


def _total(home):
    return sum((Decimal(row["cost_usd"]) for row in _rows(home)), Decimal("0"))


WORST = Decimal("0.018832")  # (12000 * 1.0 + 1024 * 5.0) / 1e6 * 1.1, as micro-dollars up


def test_the_fake_type_passes_unwrapped(tmp_path, home):
    """An adapter of exactly the fake type is returned as it is, with no allowlist."""
    model = FakeModel()
    assert gate(model, {}, fake_type=FakeModel, ai_home=home) is model


def test_a_stub_that_claims_the_fake_id_is_refused(tmp_path, home):
    """Claiming the id 'fake' is not enough: a stub of another type needs a passing row."""
    with pytest.raises(GateRefused):
        _gate(Stub(model_id="fake"), _allowlist(tmp_path), home)


def test_an_adapter_with_no_allowlist_entry_is_refused(tmp_path, home):
    """A model that is not in the allowlist is refused."""
    with pytest.raises(GateRefused):
        _gate(Stub(model_id="other-model"), _allowlist(tmp_path), home)


def test_an_entry_whose_eval_row_has_not_passed_is_refused(tmp_path, home):
    """An eval status other than pass refuses the adapter."""
    path = _allowlist(tmp_path, {"eval_status": "fail"})
    with pytest.raises(GateRefused):
        _gate(Stub(), path, home)


def test_an_unset_price_is_refused(tmp_path, home):
    """A null price (unset) refuses the adapter before any call."""
    path = _allowlist(tmp_path, {"price_in": None})
    with pytest.raises(GateRefused):
        _gate(Stub(), path, home)


def test_a_missing_eval_row_file_is_refused_at_load(tmp_path, home):
    """With no eval row file the entry is not loaded, so the adapter is refused."""
    path = _allowlist(tmp_path, row=False)
    assert load_allowlist(path) == {}
    with pytest.raises(GateRefused):
        _gate(Stub(), path, home)


def test_an_eval_row_removed_after_load_is_refused(tmp_path, home):
    """The gate checks the row file again, so a row removed after load refuses the call."""
    path = _allowlist(tmp_path)
    allowlist = load_allowlist(path)
    (path.parent / "row.json").unlink()
    with pytest.raises(GateRefused):
        gate(Stub(), allowlist, fake_type=FakeModel, ai_home=home)


def test_a_passing_entry_gives_a_gated_adapter(tmp_path, home):
    """A passing entry with prices and a row gives a GatedAdapter that delegates the id."""
    gated = _gate(Stub(), _allowlist(tmp_path), home)
    assert isinstance(gated, GatedAdapter)
    assert gated.id == "model-a"
    assert gated.eval_status == "pass"
    assert gated.label == "stub model"
    assert gated.cost == "stub cost"
    assert gated.serial is True


def test_load_of_a_missing_or_bad_file_is_empty(tmp_path):
    """A missing file, bad JSON or a JSON value with no models list gives an empty allowlist."""
    assert load_allowlist(tmp_path / "absent.json") == {}
    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    assert load_allowlist(bad) == {}
    shape = tmp_path / "shape.json"
    shape.write_text('{"models": 3}')
    assert load_allowlist(shape) == {}


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1"])
def test_a_non_finite_or_negative_price_drops_the_entry(tmp_path, value):
    """A NaN, an infinity or a negative price is not a valid entry."""
    path = tmp_path / "allow.json"
    (tmp_path / "row.json").write_text("{}")
    entry = (
        '{"id": "m", "profile_id": null, "price_out": 5.0, "premium": 0.1, '
        '"eval_status": "pass", "eval_row": "row.json", "price_in": ' + value + "}"
    )
    path.write_text('{"models": [' + entry + "]}")
    assert load_allowlist(path) == {}


def test_a_duplicate_id_drops_both_entries(tmp_path):
    """Two entries with one id are ambiguous, so neither is used."""
    (tmp_path / "row.json").write_text("{}")
    entry = {
        "id": "m",
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": "row.json",
    }
    path = tmp_path / "allow.json"
    path.write_text(json.dumps({"models": [entry, dict(entry)]}))
    assert load_allowlist(path) == {}


def test_a_valid_row_and_an_invalid_row_with_one_id_drop_both(tmp_path):
    """The duplicate count uses the raw rows, so a bad second row also drops the good first one."""
    (tmp_path / "row.json").write_text("{}")
    good = {
        "id": "m",
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": "row.json",
    }
    bad = dict(good, price_in=-1.0)
    path = tmp_path / "allow.json"
    path.write_text(json.dumps({"models": [good, bad]}))
    assert load_allowlist(path) == {}


def test_a_400_digit_price_drops_only_its_entry(tmp_path):
    """A huge bare integer price raises OverflowError: that entry goes, the next one stays."""
    (tmp_path / "row.json").write_text("{}")
    huge = (
        '{"id": "big", "profile_id": null, "price_in": ' + "9" * 400 + ', "price_out": 5.0, '
        '"premium": 0.1, "eval_status": "pass", "eval_row": "row.json"}'
    )
    ok = (
        '{"id": "ok", "profile_id": null, "price_in": 1.0, "price_out": 5.0, '
        '"premium": 0.1, "eval_status": "pass", "eval_row": "row.json"}'
    )
    path = tmp_path / "allow.json"
    path.write_text('{"models": [' + huge + ", " + ok + "]}")
    assert set(load_allowlist(path)) == {"ok"}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("premium", "1e9"),
        ("premium", "-0.1"),
        ("premium", "1.5"),
        ("premium", "NaN"),
        ("premium", "Infinity"),
        ("price_in", "0"),
        ("price_out", "1000000"),
        ("price_out", "-1"),
    ],
)
def test_a_price_or_premium_out_of_range_drops_the_entry(tmp_path, field, value):
    """Premium must be 0 to 1.0. A price must be above 0 and at most 1000 USD per million tokens."""
    (tmp_path / "row.json").write_text("{}")
    fields = {"price_in": "1.0", "price_out": "5.0", "premium": "0.1"}
    fields[field] = value
    entry = (
        '{"id": "m", "profile_id": null, "eval_status": "pass", "eval_row": "row.json", '
        + ", ".join(f'"{key}": {val}' for key, val in fields.items())
        + "}"
    )
    path = tmp_path / "allow.json"
    path.write_text('{"models": [' + entry + "]}")
    assert load_allowlist(path) == {}


def test_the_range_edges_of_price_and_premium_are_kept(tmp_path):
    """Premium 0 and 1.0, and a price of 1000, are inside the range and load."""
    (tmp_path / "row.json").write_text("{}")
    path = _allowlist(tmp_path, {"premium": 1.0, "price_out": 1000.0})
    assert load_allowlist(path)["model-a"]["premium"] == 1.0
    path = _allowlist(tmp_path, {"premium": 0})
    assert load_allowlist(path)["model-a"]["premium"] == 0.0


def test_an_eval_row_outside_the_allowlist_folder_is_dropped(tmp_path):
    """An eval row path that climbs out of the allowlist folder is not accepted."""
    base = tmp_path / "list"
    base.mkdir()
    (tmp_path / "outside.json").write_text("{}")
    entry = {
        "id": "m",
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": "../outside.json",
    }
    path = base / "allow.json"
    path.write_text(json.dumps({"models": [entry]}))
    assert load_allowlist(path) == {}


def test_a_kill_switch_refuses_before_the_call(tmp_path, home, monkeypatch):
    """With CERBERUS_AI_OFF set, the call is refused and the inner adapter is not called."""
    monkeypatch.setenv("CERBERUS_AI_OFF", "1")
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024)
    assert caught.value.reason == "ai_off"
    assert stub.calls == 0
    assert not (home / ledger.LEDGER_NAME).exists()


def test_a_kill_file_refuses_before_the_call(tmp_path, home):
    """With the .ai-off file present, the call is refused and nothing is booked."""
    home.mkdir(mode=0o700)
    (home / ".ai-off").write_text("")
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024)
    assert caught.value.reason == "ai_off"
    assert stub.calls == 0
    assert _rows(home) == []


def test_a_running_eval_sweep_refuses_the_turn(tmp_path, home):
    """A held lock on ai-spend.jsonl refuses the call with eval_running, before any reserve."""
    home.mkdir(mode=0o700)
    eval_file = home / ledger.EVAL_LEDGER_NAME
    eval_file.write_text("")
    holder = os.open(eval_file, os.O_RDWR)
    try:
        fcntl.flock(holder, fcntl.LOCK_EX)
        stub = Stub()
        gated = _gate(stub, _allowlist(tmp_path), home)
        with pytest.raises(CallRefused) as caught:
            gated.complete("sys", [], [], 1024)
        assert caught.value.reason == "eval_running"
    finally:
        fcntl.flock(holder, fcntl.LOCK_UN)
        os.close(holder)
    assert stub.calls == 0
    assert _rows(home) == []


def test_the_reserve_is_booked_before_the_call(tmp_path, home):
    """The inner adapter sees the worst case already in the ledger when it runs."""
    seen = {}

    def look():
        seen["rows"] = _rows(home)

    stub = Stub(on_call=look)
    gated = _gate(stub, _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert [row["kind"] for row in seen["rows"]] == ["reserve"]
    assert Decimal(seen["rows"][0]["cost_usd"]) == WORST


def test_the_settle_books_the_usage_with_the_entry_prices(tmp_path, home):
    """Settle uses the returned usage: (1000 in, 200 out) at 1.0 and 5.0 with 10 percent extra."""
    stub = Stub(usage=(1000, 200))
    gated = _gate(stub, _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == Decimal("0.002200")


def test_a_missing_usage_books_the_worst_case(tmp_path, home):
    """A turn with no usage keeps the reserve: the worst case is the total."""
    gated = _gate(Stub(usage=None), _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == WORST


def test_a_malformed_usage_books_the_worst_case(tmp_path, home):
    """A usage that is not two whole numbers is not trusted: the worst case stays booked."""
    gated = _gate(Stub(usage="abc"), _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == WORST


@pytest.mark.parametrize(
    "usage",
    [
        (10**400, 1),  # too big for a float: the cost cannot be priced
        (1, 10**400),
        (float("inf"), 1),  # not a whole number
        (-(10**400), 1),  # negative
        (True, 1),  # a bool is not a count
        ("1000", 1),  # a string is not a count
        ("ab", 1),  # a string count of two characters
        "ab",  # a plain string as the whole usage: its characters are not counts
    ],
)
def test_an_unusable_usage_books_the_worst_case_and_returns_the_turn(tmp_path, home, usage):
    """A usage that cannot be priced settles the worst case. The caller still gets the turn."""
    stub = Stub(usage=usage)
    gated = _gate(stub, _allowlist(tmp_path), home)
    answer = gated.complete("sys", [], [], 1024, session="s1")
    assert answer.text == "reply"
    assert stub.calls == 1
    assert _total(home) == WORST


def test_a_hostile_usage_is_capped_and_the_ledger_stays_usable(tmp_path, home):
    """A huge usage books the cap, the ledger still reads, and a later reserve works."""
    gated = _gate(Stub(usage=(10**15, 10**18)), _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert [row["kind"] for row in _rows(home)] == ["reserve", "settle"]
    later = Stub(usage=None)
    gated_later = _gate(later, _allowlist(tmp_path), home)
    gated_later.complete("sys", [], [], 1024, session="s2")
    assert later.calls == 1
    kinds = [row["kind"] for row in _rows(home)]
    assert kinds == ["reserve", "settle", "reserve", "settle"]


def test_a_usage_over_the_settle_cap_books_exactly_the_cap(tmp_path, home):
    """A usage that costs more than twice the worst case books twice the worst case."""
    path = _allowlist(tmp_path, {"premium": 0.0})
    entry = load_allowlist(path)["model-a"]
    worst = gate_mod.worst_case_usd(entry, 1024)
    cap_micro = ledger.to_micro(worst * 2)
    gated = _gate(Stub(usage=(10**9, 10**9)), path, home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == Decimal(ledger._format(cap_micro))


def test_a_usage_under_the_settle_cap_books_the_actual_cost(tmp_path, home):
    """Usage of 5000 in and 1000 out costs 0.01 USD at 1.0 and 5.0 with no premium: booked."""
    path = _allowlist(tmp_path, {"premium": 0.0})
    entry = load_allowlist(path)["model-a"]
    worst = gate_mod.worst_case_usd(entry, 1024)
    assert 0.010 < worst * 2  # the cap (about 0.034) is above the actual cost
    gated = _gate(Stub(usage=(5_000, 1_000)), path, home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == Decimal("0.010000")


def test_a_usage_of_zero_books_the_floor_not_zero(tmp_path, home):
    """(0, 0) reports no cost, so the settle books the floor: the estimated input at 1.0 + 10%.

    The system text is 3 characters and the history is "[]", 5 in all, so 2 tokens: 2.2e-6
    USD, rounded up to 3 micro-dollars.
    """
    gated = _gate(Stub(usage=(0, 0)), _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    assert _total(home) == Decimal("0.000003")


def test_a_low_usage_books_at_least_the_floor(tmp_path, home):
    """(1, 1) costs far less than the floor of a 4000-character history, so the floor is booked."""
    history = ["x" * 4000]  # about 1002 tokens: a floor of 0.001103 USD at 1.0 + 10%
    gated = _gate(Stub(usage=(1, 1)), _allowlist(tmp_path), home)
    gated.complete("sys", history, [], 1024, session="s1")
    assert _total(home) == Decimal("0.001103")


def test_a_usage_above_the_floor_books_the_actual_cost(tmp_path, home):
    """A usage of 5000 in and 1000 out (0.01 USD, 0.011 with 10%) is above the floor and is booked.

    0.01 * 1.1 is 0.011000000000000001 as a float, so the settle rounds up to 11001 micro-dollars.
    """
    history = ["x" * 4000]
    gated = _gate(Stub(usage=(5_000, 1_000)), _allowlist(tmp_path), home)
    gated.complete("sys", history, [], 1024, session="s1")
    assert _total(home) == Decimal("0.011001")


def test_the_floor_never_exceeds_the_worst_case(tmp_path, home):
    """A history far larger than the input estimate is floored at the worst case, not above it."""
    history = ["x" * 400_000]  # about 100000 tokens: its raw floor is above the worst case
    gated = _gate(Stub(usage=(0, 0)), _allowlist(tmp_path), home)
    gated.complete("sys", history, [], 1024, session="s1")
    assert _total(home) == WORST


def test_an_empty_history_gives_a_small_floor(tmp_path, home):
    """With no history and no system text the floor is a few micro-dollars, not the worst case."""
    gated = _gate(Stub(usage=(0, 0)), _allowlist(tmp_path), home)
    gated.complete("", [], [], 1024, session="s1")
    assert 0 < _total(home) < Decimal("0.0001")


@pytest.mark.parametrize(
    ("max_output_tokens", "reason"),
    [
        (10**400, "ledger_error"),  # too big to price
        (10**30, "ledger_error"),  # over the limit
        (10**6 + 1, "ledger_error"),  # one over the limit
        (-1, "ledger_error"),  # negative
        (True, "ledger_error"),  # a bool is not a count
        (1.5, "ledger_error"),  # not a whole number
    ],
)
def test_a_bad_output_limit_refuses_before_any_call(tmp_path, home, max_output_tokens, reason):
    """A max_output_tokens that is not a whole number from 0 to 10**6 refuses before the call."""
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], max_output_tokens, session="s1")
    assert caught.value.reason == reason
    assert stub.calls == 0
    assert _rows(home) == []


def test_the_largest_output_limit_passes_the_input_check(tmp_path, home):
    """10**6 is the limit itself: not a ledger error, but its worst case is over the session cap."""
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 10**6, session="s1")
    assert caught.value.reason == "cap_session"
    assert stub.calls == 0


def test_an_overflow_in_the_worst_case_refuses_with_ledger_error(tmp_path, home, monkeypatch):
    """If the worst-case price raises OverflowError, the call is refused, not raised raw."""

    def overflow(entry, max_output_tokens, input_tokens=gate_mod.INPUT_TOKENS):
        raise OverflowError("too big")

    monkeypatch.setattr(gate_mod, "worst_case_usd", overflow)
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="s1")
    assert caught.value.reason == "ledger_error"
    assert stub.calls == 0


def test_an_exception_does_not_settle(tmp_path, home):
    """A call that raises keeps the reserve and re-raises the error."""
    gated = _gate(Stub(exc=RuntimeError("boom")), _allowlist(tmp_path), home)
    with pytest.raises(RuntimeError):
        gated.complete("sys", [], [], 1024, session="s1")
    assert [row["kind"] for row in _rows(home)] == ["reserve"]
    assert _total(home) == WORST


def test_a_cancel_does_not_settle(tmp_path, home):
    """A cancelled call keeps the reserve too."""
    gated = _gate(Stub(exc=Cancelled()), _allowlist(tmp_path), home)
    with pytest.raises(Cancelled):
        gated.complete("sys", [], [], 1024, session="s1")
    assert [row["kind"] for row in _rows(home)] == ["reserve"]
    assert _total(home) == WORST


def test_a_refused_settle_returns_the_turn_and_keeps_the_reserve(tmp_path, home, caplog):
    """The model answered, then the ledger refuses the settle. The turn is returned, not raised.

    The reserve row stays in the file, and the next call refuses with ledger_error. No text of the
    answer reaches the log.
    """
    ledger_file = home / ledger.LEDGER_NAME

    def break_ledger():
        with ledger_file.open("a", encoding="utf-8") as handle:
            handle.write("not a ledger row\n")  # a bad line: the settle reads it and refuses

    model = Stub(on_call=break_ledger)
    gated = _gate(model, _allowlist(tmp_path), home)
    answer = gated.complete("sys", [], [], 1024, session="s1")
    assert answer.text == "reply", "a refused settle must return the turn, not raise"
    assert "reply" not in caplog.text
    assert [row["kind"] for row in _rows_lenient(home)] == ["reserve"]
    booked = sum((Decimal(row["cost_usd"]) for row in _rows_lenient(home)), Decimal("0"))
    assert booked == WORST, "the reserve stays booked: no cap is weakened"
    with pytest.raises(CallRefused) as refused:
        gated.complete("sys", [], [], 1024, session="s1")
    assert refused.value.reason == "ledger_error"
    assert model.calls == 1, "the next call must not reach the model"


def test_a_settle_after_the_ledger_is_renamed_never_starts_a_new_one(tmp_path, home):
    """The ledger is renamed during the call: the settle refuses, and the next call must not
    start a new ledger (the caps would count from zero). The _settle_failed flag refuses it.
    """
    ledger_file = home / ledger.LEDGER_NAME
    moved = home / "moved-away.jsonl"

    def rename_ledger():
        ledger_file.rename(moved)

    model = Stub(on_call=rename_ledger)
    gated = _gate(model, _allowlist(tmp_path), home)
    answer = gated.complete("sys", [], [], 1024, session="s1")
    assert answer.text == "reply", "a refused settle must return the turn, not raise"
    assert not ledger_file.exists()
    with pytest.raises(CallRefused) as refused:
        gated.complete("sys", [], [], 1024, session="s1")
    assert refused.value.reason == "ledger_error"
    assert model.calls == 1, "the next call must not reach the model"
    assert not ledger_file.exists(), "no new ledger may appear after a refused settle"
    assert moved.exists(), "the old ledger stays as the audit trail"


def test_a_refused_settle_logs_only_the_reason_code(tmp_path, home, caplog):
    """The warning names the reason code and nothing else: no text of the answer or the file."""
    ledger_file = home / ledger.LEDGER_NAME

    def break_ledger():
        with ledger_file.open("a", encoding="utf-8") as handle:
            handle.write("not a ledger row\n")

    gated = _gate(Stub(on_call=break_ledger), _allowlist(tmp_path), home)
    gated.complete("sys", [], [], 1024, session="s1")
    messages = [r.getMessage() for r in caplog.records if r.name == gate_mod.__name__]
    assert messages == ["settle refused: ledger_error"]
    assert "not a ledger row" not in caplog.text
    assert "reply" not in caplog.text


def _rows_lenient(home):
    """The valid rows of the ledger, skipping the bad line a test appended."""
    lines = (home / ledger.LEDGER_NAME).read_text(encoding="utf-8").splitlines()
    rows = []
    for line in lines[1:]:
        try:
            rows.append(json.loads(line))
        except ValueError:
            continue
    return rows


def test_the_session_cap_refuses_the_sixth_call(tmp_path, home):
    """Five worst cases of 0.0188 fit under 0.10; the sixth refuses with cap_session."""
    stub = Stub(usage=None)
    gated = _gate(stub, _allowlist(tmp_path), home)
    for n in range(5):
        gated.complete("sys", [], [], 1024, session="s1", turn=n + 1)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="s1", turn=6)
    assert caught.value.reason == "cap_session"
    assert stub.calls == 5


def test_the_turn_cap_refuses_the_fourth_call_in_one_turn(tmp_path, home):
    """Three worst cases in one turn fit under 0.06; the fourth refuses with cap_turn."""
    stub = Stub(usage=None)
    gated = _gate(stub, _allowlist(tmp_path), home)
    for _ in range(3):
        gated.complete("sys", [], [], 1024, session="s1", turn=1)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="s1", turn=1)
    assert caught.value.reason == "cap_turn"
    assert stub.calls == 3


def test_the_day_cap_refuses_the_sixteenth_session_call(tmp_path, home):
    """Fifteen worst cases in separate sessions fit under 0.30; the sixteenth refuses."""
    stub = Stub(usage=None)
    gated = _gate(stub, _allowlist(tmp_path), home)
    for n in range(15):
        gated.complete("sys", [], [], 1024, session=f"s{n}", turn=1)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="s99", turn=1)
    assert caught.value.reason == "cap_day"
    assert stub.calls == 15


def test_a_month_outside_the_table_refuses_with_cap_month(tmp_path, home):
    """January 2027 is not in the month table: the first call is refused, the stub never runs."""
    stub = Stub()
    gated = _gate(stub, _allowlist(tmp_path), home, clock=lambda: JAN_2027)
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="s1")
    assert caught.value.reason == "cap_month"
    assert stub.calls == 0


def test_a_month_cap_inside_the_table_refuses_with_cap_month(tmp_path, home, monkeypatch):
    """With a small month line, the second call of the month refuses with cap_month."""
    small = replace(ledger.CONSOLE_CAPS, month={"2026-12": 30_000})
    stub = Stub(usage=None)
    gated = _gate(stub, _allowlist(tmp_path), home, caps=small)
    gated.complete("sys", [], [], 1024, session="a")
    with pytest.raises(CallRefused) as caught:
        gated.complete("sys", [], [], 1024, session="b")
    assert caught.value.reason == "cap_month"
    assert stub.calls == 1


def test_the_reason_names_are_the_plan_names():
    """Every refusal reason is one of the eight fixed names (plan 20.2, and ledger_missing)."""
    assert set(CALL_REASONS) == {
        "ai_off",
        "eval_running",
        "cap_session",
        "cap_turn",
        "cap_day",
        "cap_month",
        "ledger_error",
        "ledger_missing",
    }
    with pytest.raises(ValueError):
        CallRefused("made_up_reason")


def test_the_gate_module_exports_the_refusals():
    """gate.py holds both refusal names, so callers import them from one place."""
    assert gate_mod.CallRefused is CallRefused
    assert gate_mod.GateRefused is GateRefused


DEC_10 = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()


def _dec(day):
    """Noon UTC on a day of December 2026, as an epoch time."""
    return datetime(2026, 12, day, 12, tzinfo=UTC).timestamp()


def _priced(tmp_path, home, caps, clock):
    """A gate whose call books exactly 0.06 USD: 12,000 input tokens at 5.00 per million, no output.

    0.06 is the turn cap, so one call fits a turn and only the day and month lines trip.
    """
    path = _allowlist(tmp_path, overrides={"price_in": 5.0, "price_out": 5.0, "premium": 0.0})
    return gate(
        Stub(usage=(12_000, 0)),
        load_allowlist(path),
        fake_type=FakeModel,
        ai_home=home,
        clock=clock,
        input_tokens=12_000,
        caps=caps,
    )


def test_the_eval_day_line_is_0_60_and_the_console_day_line_is_0_30(tmp_path):
    """On one day, the eval set takes ten 0.06 calls and refuses the eleventh with cap_day.

    The console set takes five calls and refuses the sixth with cap_day.
    """
    for name, caps, fits in (("eval", ledger.EVAL_CAPS, 10), ("console", ledger.CONSOLE_CAPS, 5)):
        gated = _priced(tmp_path, tmp_path / name, caps, lambda: DEC_10)
        for n in range(fits):
            gated.complete("", [], [], 0, session=f"{name}{n}", turn=1)
        with pytest.raises(CallRefused) as caught:
            gated.complete("", [], [], 0, session=f"{name}-over", turn=1)
        assert caught.value.reason == "cap_day", name


def test_the_eval_month_line_is_2_00_and_the_console_month_line_is_1_00(tmp_path):
    """Two calls a day. The eval set takes 33 calls in 2026-12 and refuses the 34th with cap_month.

    The console set takes 16 and refuses the 17th. January 2027 has no room under either set.
    """
    holder = {"now": DEC_10}
    for name, caps, fits in (("eval", ledger.EVAL_CAPS, 33), ("console", ledger.CONSOLE_CAPS, 16)):
        gated = _priced(tmp_path, tmp_path / name, caps, lambda: holder["now"])
        for n in range(fits):
            holder["now"] = _dec(1 + n // 2)
            gated.complete("", [], [], 0, session=f"{name}{n}", turn=1)
        holder["now"] = _dec(1 + fits // 2)
        with pytest.raises(CallRefused) as caught:
            gated.complete("", [], [], 0, session=f"{name}-over", turn=1)
        assert caught.value.reason == "cap_month", name
    holder["now"] = datetime(2027, 1, 5, 12, tzinfo=UTC).timestamp()
    january = _priced(tmp_path, tmp_path / "jan", ledger.EVAL_CAPS, lambda: holder["now"])
    with pytest.raises(CallRefused) as caught:
        january.complete("", [], [], 0, session="jan", turn=1)
    assert caught.value.reason == "cap_month"


def test_eval_rows_use_the_console_month_room(tmp_path):
    """Sixteen eval calls book 0.96 in 2026-12. The console set then refuses on the month line."""
    holder = {"now": DEC_10}
    home = tmp_path / "shared"
    eval_gate = _priced(tmp_path, home, ledger.EVAL_CAPS, lambda: holder["now"])
    for n in range(16):
        holder["now"] = _dec(1 + n // 2)
        eval_gate.complete("", [], [], 0, session=f"e{n}", turn=1)
    holder["now"] = _dec(9)
    console_gate = _priced(tmp_path, home, ledger.CONSOLE_CAPS, lambda: holder["now"])
    with pytest.raises(CallRefused) as caught:
        console_gate.complete("", [], [], 0, session="c", turn=1)
    assert caught.value.reason == "cap_month"


def test_a_bare_gated_adapter_uses_the_console_caps(home):
    """A GatedAdapter built without `caps` keeps the console set, never the eval set."""
    adapter = GatedAdapter(Stub(), {"eval_status": "pass"}, ai_home=home)
    assert adapter._caps is ledger.CONSOLE_CAPS


def test_the_default_gate_uses_the_console_caps(tmp_path):
    """A gate built without `caps` refuses the sixth 0.06 call of one day: the console day line."""
    path = _allowlist(tmp_path, overrides={"price_in": 5.0, "price_out": 5.0, "premium": 0.0})
    gated = gate(
        Stub(usage=(12_000, 0)),
        load_allowlist(path),
        fake_type=FakeModel,
        ai_home=tmp_path / "default",
        clock=lambda: DEC_10,
        input_tokens=12_000,
    )
    for n in range(5):
        gated.complete("", [], [], 0, session=f"d{n}", turn=1)
    with pytest.raises(CallRefused) as caught:
        gated.complete("", [], [], 0, session="d-over", turn=1)
    assert caught.value.reason == "cap_day"
