"""The model allowlist, the eval rows and the owner config of a live model (ADR 0039 D5, D7, D8).

Stdlib only. No AWS SDK, no network. Three files:

- `model_catalog.json` (committed): one row per model key, in the format that
  `cerberus_core.gate.load_allowlist` reads, plus `offered`, `canada_source`, `label` and
  `price_page_date`. The profile id and the prices are committed here (ADR 0039 D5). They are
  null until the owner records them. A null price or profile id means the model is not offered.
- `model_eval_rows.json` (committed): `{"rows": []}` today. The owner commits a row by PR after the
  20-session eval. The row cites the run record `observability/runs/inv-eval-<date>.json` by its
  `record_sha256`.
- `<ai_home>/console-models.json` (owner, outside the repo, mode 0600): per model key the Region,
  the Region reason, `canada_confirmed` and `max_usd`. It may only lower a limit. A profile id or
  a price in this file is refused, so an owner value never replaces a committed one.

`offered_routes` and `eval_routes` return a model only when its checks pass. The core gate is
checked by the caller (bedrock_adapter). A file that is refused gives no model.
"""

import hashlib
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
# The owner file keeps only the Region choice and the limits. A committed value is never here.
OWNER_FIELDS = frozenset({"source_region", "region_reason", "max_usd", "canada_confirmed"})
COMMITTED_ONLY = frozenset({"profile_id", "price_in", "price_out", "premium"})
REGIONS = frozenset({"us-east-1", "ca-central-1"})
REASONS = frozenset(
    {"canada_not_confirmed", "canada_source_confirmed", "canada_source_refused", "no_canada_source"}
)
MODEL_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")  # no ':' and no '/': no ARN fits
PROFILE = re.compile(r"us\.[A-Za-z0-9._:-]{1,120}")  # the cross-Region `us.` profiles only
ACCOUNT_NUMBER = re.compile(r"[0-9]{12}")
# The release date stamp of a model id, `-YYYYMMDD` before `-v<n>` (for example `-20251001-v1:0`).
# Its eight digits are the one part of a profile id that is not counted (BUG-5). Only that stamp,
# and only when it is a valid date, is removed. Every other digit of the id is counted.
RELEASE_STAMP = re.compile(r"-(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])(?=-v[0-9])")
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
        "price_page_date",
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
        "house_rules_sha256",  # "absent" for the eval run (ADR 0046 D5); not the eval rules hash
        "profile_id",
        "corpus_sha256",
        "record_sha256",
    }
)
# The run records (eval_inv --live) and the eval corpus the row's hashes come from (ADR 0039 D7).
RUNS_DIR = Path(__file__).resolve().parents[2] / "observability" / "runs"
CORPUS_DIR = Path(__file__).resolve().parents[1] / "eval_inv" / "scripts"
CORPUS_FILES = ("sessions.json", "injection.json")
# The pass rules and their committed hash (eval_inv/runner.py reads the same two files).
RULES_DIR = Path(__file__).resolve().parents[1] / "eval_inv"
RULES_FILE = "rules.json"
RULES_SHA_FILE = "rules.sha256"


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
    """An owner limit: a number above 0 and at most `high`."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        _refuse("owner config: the cap is not a number")
    if not _finite(value) or not 0 < value <= high:
        _refuse("owner config: the cap is out of range")
    return float(value)


def _committed_price(value):
    """A committed price: None (not set) or a number above 0 and at most PRICE_MAX."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        _refuse("model_catalog.json: a price is not a number")
    if not _finite(value) or not 0 < value <= PRICE_MAX:
        _refuse("model_catalog.json: a price is out of range")
    return float(value)


def _committed_premium(value):
    """A committed premium: None (not set) or a number from 0 to 1."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        _refuse("model_catalog.json: the premium is not a number")
    if not _finite(value) or not 0 <= value <= 1:
        _refuse("model_catalog.json: the premium is out of range")
    return float(value)


def _counted_digits(profile: str) -> int:
    """The digits of a profile id, all of them, except one release date stamp (BUG-5).

    Called after PROFILE, so the text is ASCII. Separators and letters do not hide a digit.
    """
    rest = RELEASE_STAMP.sub("-", profile, count=1)
    return sum(c.isdigit() for c in rest)


def check_profile(profile) -> str:
    """A `us.` profile id with no ARN and no account number. Any other value refuses.

    A 12-digit number is refused when it is contiguous, or when the profile id has 12 or more
    digits in all (any separators or letters between them). The one release date stamp
    `-YYYYMMDD-v<n>` is not counted (RELEASE_STAMP). The Haiku 4.5 profile id has 4 counted digits.
    """
    if not isinstance(profile, str) or PROFILE.fullmatch(profile) is None:
        _refuse(
            "model_catalog.json: the profile id must start with us. and use . _ : - and letters"
        )
    if "arn:" in profile.lower() or ACCOUNT_NUMBER.search(profile):
        _refuse("model_catalog.json: the profile id holds a 12-digit number")
    if _counted_digits(profile) >= ACCOUNT_DIGITS:
        _refuse("model_catalog.json: the profile id holds a 12-digit number")
    return profile


def _owner_entry(raw: dict) -> dict:
    """One owner entry, checked. The Region rule of ADR 0032 (amendment 2026-12-19) is here."""
    region, reason, confirmed = raw["source_region"], raw["region_reason"], raw["canada_confirmed"]
    if type(confirmed) is not bool:
        _refuse("owner config: canada_confirmed must be true or false")
    # The type is checked first: `in` on a frozenset raises TypeError for a list or an object (BUG-7).
    if not isinstance(region, str) or region not in REGIONS:
        _refuse("owner config: the Region or the Region reason is not allowed")
    if not isinstance(reason, str) or reason not in REASONS:
        _refuse("owner config: the Region or the Region reason is not allowed")
    if region == "ca-central-1" and not (confirmed and reason == "canada_source_confirmed"):
        _refuse("owner config: ca-central-1 needs canada_confirmed and its reason")
    if region == "us-east-1" and (confirmed or reason == "canada_source_confirmed"):
        _refuse("owner config: us-east-1 is the default until Canada is confirmed")
    return {
        "source_region": region,
        "region_reason": reason,
        "max_usd": _money(raw["max_usd"], PRICE_MAX),
        "canada_confirmed": confirmed,
    }


def parse_owner(data) -> dict:
    """The owner entries by model key. A committed key (profile id, prices) or any other bad key,
    field or value refuses the whole file."""
    if not isinstance(data, dict):
        _refuse("owner config: the top level must be an object")
    out = {}
    for key, raw in data.items():
        if not isinstance(key, str) or MODEL_KEY.fullmatch(key) is None or key == "fake":
            _refuse("owner config: a model key is not valid")
        if not isinstance(raw, dict):
            _refuse("owner config: an entry has an unknown or a missing field")
        if COMMITTED_ONLY & set(raw):
            _refuse("owner config: the profile id and the prices are committed, not in this file")
        if set(raw) != OWNER_FIELDS:
            _refuse("owner config: an entry has an unknown or a missing field")
        out[key] = _owner_entry(raw)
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


def priced(raw) -> bool:
    """True when a committed row has its profile id and its three price fields set."""
    return all(
        raw.get(key) is not None for key in ("profile_id", "price_in", "price_out", "premium")
    )


def read_committed(path) -> dict:
    """The committed rows by model key. A damaged or bad committed value refuses the whole file.

    The profile id and the prices are checked here, so a bad committed value fails the catalog
    load closed (ADR 0039 D5). A row with no profile id or prices loads, and it is not offered.
    """
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=_no_duplicates)
    except (OSError, ValueError, RecursionError):
        _refuse("model_catalog.json: the file is damaged")
    out = {}
    for raw in _rows_of(data, COMMITTED_KEYS, "models", COMMITTED_FILE):
        if not isinstance(raw["id"], str) or MODEL_KEY.fullmatch(raw["id"]) is None:
            _refuse("model_catalog.json: an id is not valid")
        if not isinstance(raw["offered"], bool) or not isinstance(raw["canada_source"], bool):
            _refuse("model_catalog.json: offered and canada_source are true or false")
        # The text fields are served or read later: a dict or a number must not load (BUG-6).
        if not all(isinstance(raw[k], str) for k in ("label", "eval_row", "eval_status")):
            _refuse("model_catalog.json: label, eval_row and eval_status are text")
        if raw["id"] in out or raw["id"] == "fake":
            _refuse("model_catalog.json: an id is repeated or reserved")
        profile = raw["profile_id"]
        profile = None if profile is None else check_profile(profile)
        prices = [_committed_price(raw["price_in"]), _committed_price(raw["price_out"])]
        premium = _committed_premium(raw["premium"])
        page = raw["price_page_date"]
        if page is not None and not _day(page):
            _refuse("model_catalog.json: the price page date is not a date")
        if any(v is not None for v in (*prices, premium)) and page is None:
            _refuse("model_catalog.json: a price needs its price page date")
        out[raw["id"]] = dict(
            raw, profile_id=profile, price_in=prices[0], price_out=prices[1], premium=premium
        )
    return out


def read_rows(path) -> list:
    """The eval rows. A damaged file refuses. A missing file gives no rows (no model is offered)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=_no_duplicates)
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
        if not all(
            isinstance(row[k], str)
            for k in ("profile_id", "corpus_sha256", "record_sha256", "house_rules_sha256")
        ):
            _refuse("model_eval_rows.json: a row has a bad profile id or hash")
    return rows


def corpus_sha256(corpus_dir=CORPUS_DIR) -> str:
    """The sha256 of the committed eval corpus files, read now (never taken from a row).

    Each file adds its name and its length before its bytes, so the split of the bytes is fixed.
    """
    digest = hashlib.sha256()
    for name in CORPUS_FILES:
        data = (Path(corpus_dir) / name).read_bytes()
        digest.update(name.encode() + b"\n" + str(len(data)).encode() + b"\n" + data)
    return digest.hexdigest()


def rules_sha256(rules_dir=RULES_DIR):
    """The sha256 of `rules.json` when it equals the committed `rules.sha256`, else None.

    Read at server start (`--bedrock`). None fails closed: no row can match it, so no model is
    offered. The pass rules themselves are loaded by eval_inv, which the server does not import.
    """
    try:
        raw = (Path(rules_dir) / RULES_FILE).read_bytes()
        committed = (Path(rules_dir) / RULES_SHA_FILE).read_text(encoding="ascii").split()[0]
    except (OSError, UnicodeError, IndexError):
        return None
    digest = hashlib.sha256(raw).hexdigest()
    return digest if digest == committed else None


def record_name(day: str) -> str:
    """The run record of one day: `inv-eval-<date>.json`. One live eval per day (see write_run)."""
    return f"inv-eval-{day}.json"


def record_sha256(records_dir, day: str):
    """The sha256 of the run record of `day`, or None when it is missing or unreadable."""
    try:
        return hashlib.sha256((Path(records_dir) / record_name(day)).read_bytes()).hexdigest()
    except OSError:
        return None


def _record_ok(row: dict, records_dir) -> bool:
    """True when the row's record file exists, hashes to the row's value, and says the same.

    The file must parse (no duplicate keys). Its `proposed_row` must equal the row without its
    `record_sha256`. Every case must have passed, and the session cases must be 20 of 20, the
    same count the row claims. A row that cites the hash of a failing record is not offered.
    """
    try:
        raw = (Path(records_dir) / record_name(row["date"])).read_bytes()
    except OSError:
        return False
    if hashlib.sha256(raw).hexdigest() != row["record_sha256"]:
        return False
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_no_duplicates)
    except (UnicodeDecodeError, ValueError, RecursionError):
        return False
    if not isinstance(data, dict):
        return False
    proposed = data.get("proposed_row")
    if proposed != {k: v for k, v in row.items() if k != "record_sha256"}:
        return False
    cases = data.get("cases")
    if not isinstance(cases, list) or not cases:
        return False
    if not all(isinstance(c, dict) and c.get("passed") is True for c in cases):
        return False
    sessions = [c for c in cases if c.get("kind") == "session"]
    counts = (proposed.get("sessions_passed"), proposed.get("sessions_total"))
    return len(sessions) == SESSIONS and counts == (SESSIONS, SESSIONS)


def _passing(
    rows, key, *, prompt_sha, rules_sha, profile_id, corpus_sha, records_dir, house_sha="absent"
):
    """The newest row of `key` on the current hashes, when every such row passed.

    The current hashes are the prompt, the rules, the committed profile id, the corpus hash and the
    house rules hash (`house_sha`, "absent" for the eval run; ADR 0046 D5, D6).
    A row passed when it has 20 of 20 sessions, the injection suite passed, and its run record
    file exists, hashes to the row's `record_sha256` and says the same (see `_record_ok`).
    Every row of `key` on the current values must pass: one failing row blocks the model (fail
    closed). Rows on older values are history and do not count. None when no row of `key` is
    current.
    """
    current = [
        row
        for row in rows
        if row["model"] == key
        and row["prompt_sha256"] == prompt_sha
        and row["rules_sha256"] == rules_sha
        and row["profile_id"] == profile_id
        and row["corpus_sha256"] == corpus_sha
        and row["house_rules_sha256"] == house_sha
    ]
    passed = [
        row
        for row in current
        if row["sessions_total"] == SESSIONS
        and row["sessions_passed"] == SESSIONS
        and row["injection_passed"] is True
        and _record_ok(row, records_dir)
    ]
    if not current or len(passed) != len(current):
        return None
    return max(current, key=lambda row: row["date"])


def house_row_passes(
    rows, key, house_sha, *, prompt_sha, rules_sha, profile_id, corpus_sha, records_dir
) -> bool:
    """True when a passing row of `key` exists for this exact house rules hash (ADR 0046 D6).

    A session sends a present house rules file to a live model only when this is True.
    """
    return (
        _passing(
            rows,
            key,
            prompt_sha=prompt_sha,
            rules_sha=rules_sha,
            profile_id=profile_id,
            corpus_sha=corpus_sha,
            records_dir=records_dir,
            house_sha=house_sha,
        )
        is not None
    )


def _canada_ok(raw: dict, cfg: dict) -> bool:
    """A model with no Canadian source is us-east-1 only, and never confirmed as Canada."""
    return bool(raw["canada_source"]) or (
        cfg["source_region"] == "us-east-1" and not cfg["canada_confirmed"]
    )


def _route(key, raw, cfg, *, eval_label, eval_status, eval_row) -> dict:
    """The entry that cerberus_core.gate reads, built from the committed row and the owner entry."""
    return {
        "id": key,
        "label": raw["label"],
        "eval_label": eval_label,
        "eval_status": eval_status,
        "eval_row": Path(eval_row),
        "profile_id": raw["profile_id"],
        "price_in": raw["price_in"],
        "price_out": raw["price_out"],
        "premium": raw["premium"],
        "source_region": cfg["source_region"],
        "region_reason": cfg["region_reason"],
        "max_usd": cfg["max_usd"],
        "canada_confirmed": cfg["canada_confirmed"],
    }


def _fits(route: dict) -> bool:
    """True when one worst-case call is within the owner's cap (the cap may only be lower)."""
    return worst_case_usd(route, MAX_OUTPUT_TOKENS, INPUT_TOKENS) <= route["max_usd"]


def offered_routes(
    committed: dict,
    rows: list,
    owner: dict,
    *,
    prompt_sha,
    rules_sha,
    rows_path,
    corpus_sha,
    records_dir,
    house_sha="absent",
):
    """The routes of the models that pass every check of ADR 0039 D8 (not the core gate).

    A route is the entry that cerberus_core.gate reads: `eval_status` is "pass" only here. The
    Region fields are the owner's and may change at run time (a refused Region, see the adapter).
    The money OK is checked by the caller (offered_factories), before this function runs.
    """
    routes = {}
    for key, raw in committed.items():
        cfg = owner.get(key)
        if raw["offered"] is not True or cfg is None or not priced(raw):
            continue
        if not _canada_ok(raw, cfg):
            continue
        row = _passing(
            rows,
            key,
            prompt_sha=prompt_sha,
            rules_sha=rules_sha,
            profile_id=raw["profile_id"],
            corpus_sha=corpus_sha,
            records_dir=records_dir,
            house_sha=house_sha,
        )
        if row is None:
            continue
        route = _route(
            key,
            raw,
            cfg,
            eval_label=f"pass {SESSIONS}/{SESSIONS} {row['date']}",
            eval_status="pass",
            eval_row=rows_path,
        )
        if _fits(route):
            routes[key] = route
    return routes


def eval_routes(committed: dict, owner: dict, *, rows_path) -> dict:
    """The routes of `eval_inv --live`: the committed profile id and prices, and the owner entry.

    No eval row is needed: the first live eval is the run that writes the row (ADR 0039 D7). The
    money OK and the core spend checks are the caller's and the adapter's. The status label says
    so, and the core gate is not asked (its check of a passing row would make a row a prerequisite).
    """
    routes = {}
    for key, raw in committed.items():
        cfg = owner.get(key)
        if cfg is None or not priced(raw) or not _canada_ok(raw, cfg):
            continue
        route = _route(
            key,
            raw,
            cfg,
            eval_label="eval run, no row yet",
            eval_status="eval-run",
            eval_row=rows_path,
        )
        if _fits(route):
            routes[key] = route
    return routes
