"""The model allowlist, the eval rows and the owner config of a live model (ADR 0039 D5, D7, D8).

Stdlib only. No AWS SDK, no network. Three files:

- `model_catalog.json` (committed): one row per model key, in the format that
  `cerberus_core.gate.load_allowlist` reads, plus `offered`, `canada_source` and `label`. The
  prices are null and `offered` is false today.
- `model_eval_rows.json` (committed): `{"rows": []}` today. The owner adds a row after the
  20-session eval, with the current prompt hash and the rules hash.
- `<ai_home>/console-models.json` (owner, outside the repo, mode 0600): per model key the
  profile id, the Region, the Region reason, the prices, the premium, the most one call may
  reserve, and `canada_confirmed`. No value of it is committed.

`offered_routes` returns a model only when every check of ADR 0039 D8 passes. The core gate is
checked by the caller (bedrock_adapter.offered_factories). A file that is refused gives no model.
"""

import json
import math
import os
import re
import stat
from datetime import UTC, date, datetime
from pathlib import Path

from cerberus_core.gate import INPUT_TOKENS, worst_case_usd

from cerberus_investigator.loop import MAX_OUTPUT_TOKENS

OWNER_FILE = "console-models.json"
COMMITTED_FILE = "model_catalog.json"
ROWS_FILE = "model_eval_rows.json"
MAX_FILE_BYTES = 16 * 1024
SESSIONS = 20  # the eval: 20 sessions, each must pass (ADR 0039 D7; plan 21.11e)
PRICE_MAX = 1000.0  # USD per million tokens; the same limit as cerberus_core
OWNER_MODE = stat.S_IRUSR | stat.S_IWUSR  # 0600, built from the constants (never a literal)
FIELDS = frozenset(
    {
        "profile_id",
        "source_region",
        "region_reason",
        "price_in",
        "price_out",
        "premium",
        "max_usd",
        "canada_confirmed",
    }
)
REGIONS = frozenset({"us-east-1", "ca-central-1"})
REASONS = frozenset(
    {"canada_not_confirmed", "canada_source_confirmed", "canada_source_refused", "no_canada_source"}
)
MODEL_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")  # no ':' and no '/': no ARN fits
PROFILE = re.compile(r"us\.[A-Za-z0-9._:-]{1,120}")  # the cross-Region `us.` profiles only
ACCOUNT_NUMBER = re.compile(r"[0-9]{12}")
# Digit runs joined by one separator (any character that is not a letter or a digit). An account
# number split by `.`, `-`, `:` or `_` forms one chain. The Haiku 4.5 profile id in the tests stays
# below ACCOUNT_DIGITS in one chain (see test_a_realistic_profile_id_with_date_digits_is_accepted).
DIGIT_CHAIN = re.compile(r"[0-9]+(?:[^0-9A-Za-z][0-9]+)*")
ACCOUNT_DIGITS = 12
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
# The dated money OKs (ADR 0039 D8 gate 3): inclusive (first, last) days. Empty until the owner
# records one. A test ties this list to docs/adr-status.md (console/tests/test_bedrock_adapter.py).
MONEY_OK_WINDOWS: tuple = ()
COMMITTED_KEYS = frozenset(
    {
        "id",
        "label",
        "offered",
        "canada_source",
        "eval_row",
        "eval_status",
        "profile_id",
        "price_in",
        "price_out",
        "premium",
    }
)
ROW_KEYS = frozenset(
    {
        "model",
        "date",
        "sessions_passed",
        "sessions_total",
        "injection_passed",
        "prompt_sha256",
        "rules_sha256",
    }
)


def utc_today() -> str:
    """The real UTC date as YYYY-MM-DD. The default clock of the money check."""
    return datetime.now(UTC).date().isoformat()


def _day(value) -> bool:
    """True when `value` is a real calendar date written as YYYY-MM-DD."""
    if not isinstance(value, str) or DATE.fullmatch(value) is None:
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def money_ok_today(windows, today) -> bool:
    """True when `today` (YYYY-MM-DD, UTC) lies in a dated OK window. Fail closed on any doubt.

    The window is checked against `today`, never against a date the owner typed. A malformed
    day, a window that ends before it starts, or a malformed window gives False. An empty list
    gives False (no OK is recorded).
    """
    if not _day(today):
        return False
    for window in windows:
        if not isinstance(window, tuple | list) or len(window) != 2:
            return False
        first, last = window
        if not (_day(first) and _day(last)) or last < first:
            return False
    return any(first <= today <= last for first, last in windows)


class ConfigRefused(Exception):
    """A model file is refused. The text is fixed: it names the cause, never a value."""


def _refuse(text: str):
    raise ConfigRefused(text)


def _no_duplicates(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("duplicate key")
        out[key] = value
    return out


def _finite(value) -> bool:
    """True when `value` is a finite number. A whole number too big for a float refuses (False)."""
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _money(value, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        _refuse("owner config: a price or premium is not a number")
    if not _finite(value) or not 0 < value <= high:
        _refuse("owner config: a price or the cap is out of range")
    return float(value)


def _premium(value) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        _refuse("owner config: the premium is not a number")
    if not _finite(value) or not 0 <= value <= 1:
        _refuse("owner config: the premium is out of range")
    return float(value)


def _chain_digits(profile: str) -> int:
    """The most digits in one chain of digit runs. Called after PROFILE, so the text is ASCII."""
    return max((sum(c.isdigit() for c in run) for run in DIGIT_CHAIN.findall(profile)), default=0)


def check_profile(profile) -> str:
    """A `us.` profile id with no ARN and no account number. Any other value refuses.

    A 12-digit number is refused when it is contiguous or when its digits form one chain of 12 or
    more (split by one separator). The test profile id of Haiku 4.5 has a chain of 10.
    """
    if not isinstance(profile, str) or PROFILE.fullmatch(profile) is None:
        _refuse(
            "owner config: the profile id must start with us. and use letters, digits or . _ : -"
        )
    if "arn:" in profile.lower() or ACCOUNT_NUMBER.search(profile):
        _refuse("owner config: the profile id holds a 12-digit number")
    if _chain_digits(profile) >= ACCOUNT_DIGITS:
        _refuse("owner config: the profile id holds a 12-digit number")
    return profile


def _entry(raw: dict) -> dict:
    """One owner entry, checked. The Region rule of ADR 0032 (amendment 2026-12-19) is here."""
    region, reason, confirmed = raw["source_region"], raw["region_reason"], raw["canada_confirmed"]
    if type(confirmed) is not bool:
        _refuse("owner config: canada_confirmed must be true or false")
    if region not in REGIONS or not isinstance(reason, str) or reason not in REASONS:
        _refuse("owner config: the Region or the Region reason is not allowed")
    if region == "ca-central-1" and not (confirmed and reason == "canada_source_confirmed"):
        _refuse("owner config: ca-central-1 needs canada_confirmed and its reason")
    if region == "us-east-1" and (confirmed or reason == "canada_source_confirmed"):
        _refuse("owner config: us-east-1 is the default until Canada is confirmed")
    return {
        "profile_id": check_profile(raw["profile_id"]),
        "source_region": region,
        "region_reason": reason,
        "price_in": _money(raw["price_in"], PRICE_MAX),
        "price_out": _money(raw["price_out"], PRICE_MAX),
        "premium": _premium(raw["premium"]),
        "max_usd": _money(raw["max_usd"], PRICE_MAX),
        "canada_confirmed": confirmed,
    }


def parse_owner(data) -> dict:
    """The owner entries by model key. A bad key, field or value refuses the whole file."""
    if not isinstance(data, dict):
        _refuse("owner config: the top level must be an object")
    out = {}
    for key, raw in data.items():
        if not isinstance(key, str) or MODEL_KEY.fullmatch(key) is None or key == "fake":
            _refuse("owner config: a model key is not valid")
        if not isinstance(raw, dict) or set(raw) != FIELDS:
            _refuse("owner config: an entry has an unknown or a missing field")
        out[key] = _entry(raw)
    return out


def read_owner_config(path) -> dict:
    """The owner entries of `path`. A missing file gives {}. Any other fault refuses (fail closed).

    The file must be a regular file of this user, mode 0600, no symlink, and at most 16 KiB.
    O_NONBLOCK: a planted FIFO cannot hang the open; the fstat check below then refuses it.
    """
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return {}
    except OSError:
        _refuse("owner config: the file cannot be opened")
    with os.fdopen(fd, "rb") as handle:
        st = os.fstat(handle.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            _refuse("owner config: not a regular file of this user")
        if stat.S_IMODE(st.st_mode) != OWNER_MODE:
            _refuse("owner config: the mode must be 0600")
        raw = handle.read(MAX_FILE_BYTES + 1)
    if len(raw) > MAX_FILE_BYTES:
        _refuse("owner config: the file is too large")
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_no_duplicates)
    except (UnicodeDecodeError, ValueError, RecursionError):
        _refuse("owner config: the file is not JSON")
    return parse_owner(data)


def _rows_of(data, keys, name: str, file: str) -> list:
    """The list under `name` of a file: one object per row, each with exactly `keys`."""
    if not isinstance(data, dict) or set(data) != {name}:
        _refuse(f"{file}: bad top level")
    rows = data[name]
    if not isinstance(rows, list):
        _refuse(f"{file}: not a list")
    for row in rows:
        if not isinstance(row, dict) or set(row) != keys:
            _refuse(f"{file}: a row has bad fields")
    return rows


def read_committed(path) -> dict:
    """The committed rows by model key. A damaged committed file refuses (it is in the repo)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        _refuse("model_catalog.json: the file is damaged")
    out = {}
    for raw in _rows_of(data, COMMITTED_KEYS, "models", COMMITTED_FILE):
        if not isinstance(raw["id"], str) or MODEL_KEY.fullmatch(raw["id"]) is None:
            _refuse("model_catalog.json: an id is not valid")
        if not isinstance(raw["offered"], bool) or not isinstance(raw["canada_source"], bool):
            _refuse("model_catalog.json: offered and canada_source are true or false")
        if raw["id"] in out or raw["id"] == "fake":
            _refuse("model_catalog.json: an id is repeated or reserved")
        out[raw["id"]] = raw
    return out


def read_rows(path) -> list:
    """The eval rows. A damaged file refuses. A missing file gives no rows (no model is offered)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError, RecursionError):
        _refuse("model_eval_rows.json: the file is damaged")
    rows = _rows_of(data, ROW_KEYS, "rows", ROWS_FILE)
    for row in rows:
        if not isinstance(row["model"], str) or not isinstance(row["date"], str):
            _refuse("model_eval_rows.json: a row has a bad model or date")
        if DATE.fullmatch(row["date"]) is None or type(row["injection_passed"]) is not bool:
            _refuse("model_eval_rows.json: a row has a bad date or injection result")
        if type(row["sessions_passed"]) is not int or type(row["sessions_total"]) is not int:
            _refuse("model_eval_rows.json: a row has a bad session count")
    return rows


def _passing(rows, key: str, prompt_sha: str, rules_sha: str):
    """The newest row of `key` on the current hashes, when every such row passed.

    A row passed when it has 20 of 20 sessions and the injection suite passed. Every row of `key`
    on the current hashes must pass: one failing row blocks the model (fail closed). Rows on an
    old hash are history and do not count. None when no row of `key` is on the current hashes.
    """
    current = [
        row
        for row in rows
        if row["model"] == key
        and row["prompt_sha256"] == prompt_sha
        and row["rules_sha256"] == rules_sha
    ]
    passed = [
        row
        for row in current
        if row["sessions_total"] == SESSIONS
        and row["sessions_passed"] == SESSIONS
        and row["injection_passed"] is True
    ]
    if not current or len(passed) != len(current):
        return None
    return max(current, key=lambda row: row["date"])


def offered_routes(committed: dict, rows: list, owner: dict, *, prompt_sha, rules_sha, rows_path):
    """The routes of the models that pass every check of ADR 0039 D8 (not the core gate).

    A route is the entry that cerberus_core.gate reads: `eval_status` is "pass" only here. The
    Region fields are the owner's and may change at run time (a refused Region, see the adapter).
    The money OK is checked by the caller (offered_factories), before this function runs.
    """
    routes = {}
    for key, raw in committed.items():
        cfg = owner.get(key)
        if raw["offered"] is not True or cfg is None:
            continue
        if not raw["canada_source"] and (
            cfg["canada_confirmed"] or cfg["source_region"] != "us-east-1"
        ):
            continue  # a model with no Canadian source is us-east-1 only
        row = _passing(rows, key, prompt_sha, rules_sha)
        if row is None:
            continue
        route = {
            "id": key,
            "label": raw["label"],
            "eval_label": f"pass {SESSIONS}/{SESSIONS} {row['date']}",
            "eval_status": "pass",
            "eval_row": Path(rows_path),
            **cfg,
        }
        if worst_case_usd(route, MAX_OUTPUT_TOKENS, INPUT_TOKENS) > cfg["max_usd"]:
            continue  # one call could reserve more than the owner allows
        routes[key] = route
    return routes
