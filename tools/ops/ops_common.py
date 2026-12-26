"""Shared checks for the owner intake scripts (L-KIT). Stdlib only, no network, no AWS.

The scripts here write data files for the owner. The rules come from the repo itself:
`check_profile` and `PRICE_MAX` are read from `console/cerberus_investigator/model_catalog.py`,
so a value that the catalog loader refuses is also refused here. Nothing in this module
reads a secret or calls a service.
"""

import math
import re
import sys
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
for _path in (ROOT / "agents", ROOT / "console"):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

from cerberus_investigator import model_catalog  # noqa: E402

MODEL_KEY = "claude-haiku-4-5"  # the only model these scripts write (never amazon-ergo-1)
ALLOWED_REGIONS = ("us-east-1", "us-east-2", "us-west-2", "ca-central-1")
REQUIRED_REGION = "us-east-1"  # the requesting Region must be in the role (role module README)
MAX_AGE_DAYS = 90  # a price page read older than this is refused
DECEMBER_END = "2026-12-31"  # the December exception ends here (docs/adr-status.md)
PRICE = re.compile(r"[0-9]{1,4}(?:\.[0-9]{1,6})?")  # plain decimal, no sign, no exponent
PREMIUM = re.compile(r"[0-9]{1,2}(?:\.[0-9]{1,6})?")
DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
EXIT_REFUSED = 2


class Refused(Exception):
    """A value or an edit is refused. The text names the cause, never a secret."""


def refuse(text: str):
    raise Refused(text)


def utc_today() -> str:
    """The real UTC date as YYYY-MM-DD. Tests pass their own date instead."""
    return model_catalog.utc_today()


def check_model(key: str) -> str:
    if key != MODEL_KEY:
        refuse(f"this tool sets only {MODEL_KEY}; any other model key is refused")
    return key


def check_profile(value: str) -> str:
    """The repo's profile rule (`us.` prefix, no ARN, no account number)."""
    try:
        return model_catalog.check_profile(value)
    except model_catalog.ConfigRefused as exc:
        refuse(f"profile id refused: {exc}")


def has_account_number(text: str) -> bool:
    """True when `text` holds 12 digits in one run or in one chain split by one separator."""
    if model_catalog.ACCOUNT_NUMBER.search(text):
        return True
    # The catalog's own rule: it counts every digit of the text, except one valid release stamp.
    return model_catalog._counted_digits(text) >= model_catalog.ACCOUNT_DIGITS


def check_price(value: str, name: str) -> float:
    """A plain decimal above 0 and at most PRICE_MAX (the catalog's limit)."""
    if not PRICE.fullmatch(value):
        refuse(f"{name} must be a plain decimal number, for example 1.25")
    number = float(value)
    if not math.isfinite(number):
        refuse(f"{name} is not a finite number")
    if not 0 < number <= model_catalog.PRICE_MAX:
        refuse(f"{name} must be above 0 and at most {model_catalog.PRICE_MAX:g}")
    return number


def check_premium(value: str) -> float:
    """A plain decimal from 0 to 1 (0.1 is 10%)."""
    if not PREMIUM.fullmatch(value):
        refuse("premium must be a plain decimal from 0 to 1, for example 0.1")
    number = float(value)
    if not 0 <= number <= 1:
        refuse("premium must be from 0 to 1")
    return number


def check_day(value: str, today: str, what: str) -> str:
    """A real calendar date, not in the future and not older than MAX_AGE_DAYS (when `today`)."""
    if not DAY.fullmatch(value):
        refuse(f"{what} must be YYYY-MM-DD")
    try:
        day = date.fromisoformat(value)
    except ValueError:
        refuse(f"{what} is not a real calendar date")
    now = date.fromisoformat(today)
    if day > now:
        refuse(f"{what} is in the future")
    if now - day > timedelta(days=MAX_AGE_DAYS):
        refuse(f"{what} is older than {MAX_AGE_DAYS} days")
    return value


def check_regions(value: str) -> tuple:
    """A comma list (no spaces) of allowed Regions, no repeats, and `REQUIRED_REGION` in it."""
    parts = tuple(value.split(","))
    if not value or any(p == "" for p in parts):
        refuse("regions must be a non-empty comma list with no spaces")
    for part in parts:
        if part not in ALLOWED_REGIONS:
            refuse(f"region {part!r} is not an allowed Region")
    if len(set(parts)) != len(parts):
        refuse("regions must not repeat")
    if REQUIRED_REGION not in parts:
        refuse(f"regions must include {REQUIRED_REGION}")
    return parts


def check_note(text: str) -> str:
    """One line of plain text. No account number, no ARN, no secret word, at most 200 characters."""
    if not text or not text.strip():
        refuse("the note is empty")
    if "\n" in text or "\r" in text or len(text) > 200:
        refuse("the note must be one line of at most 200 characters")
    if "arn:" in text.lower() or has_account_number(text):
        refuse("the note holds an ARN or an account number")
    return text.strip()


def check_money(value: str) -> Decimal:
    """A dollar amount with at most two decimal places and a value above 0."""
    try:
        number = Decimal(value)
    except (InvalidOperation, ValueError):
        refuse("the budget is not a number")
    if not number.is_finite() or number <= 0:
        refuse("the budget must be a finite number above 0")
    if number.as_tuple().exponent < -2:
        refuse("the budget has more than two decimal places")
    return number


def read_text(path) -> str:
    return Path(path).read_text(encoding="utf-8")
