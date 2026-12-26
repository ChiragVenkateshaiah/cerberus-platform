"""Commit the owner's Bedrock facts for one model by PR (first-live-call guide, Step A).

The owner reads the facts in the Bedrock console and the AWS price page. This script checks
them and, with --write, edits ONLY the row of the model in
`console/cerberus_investigator/model_catalog.json`. It never touches `amazon-ergo-1`.

Routed Regions are printed for the role step. They are not written to the catalog.

Example (every value is a placeholder; use your own values, never paste them into chat):

  python3 tools/ops/model_facts.py --model claude-haiku-4-5 \\
    --profile-id us.<PROFILE_ID> --regions us-east-1,<OTHER_REGION> \\
    --price-in <PRICE_IN> --price-out <PRICE_OUT> --premium <PREMIUM> \\
    --price-page-date <YYYY-MM-DD> --check

Exit codes: 0 when the facts pass (and the file is written with --write), 2 when refused.
"""

import argparse
import difflib
import json
import os
import sys
from pathlib import Path

from cerberus_investigator import model_catalog
from ops_common import (
    EXIT_REFUSED,
    MODEL_KEY,
    ROOT,
    Refused,
    check_day,
    check_model,
    check_premium,
    check_price,
    check_profile,
    check_regions,
    read_text,
    refuse,
    utc_today,
)

CATALOG = ROOT / "console" / "cerberus_investigator" / "model_catalog.json"
ROW_FIELDS = ("profile_id", "price_in", "price_out", "premium", "price_page_date")


def canonical(data) -> str:
    """The layout the committed file uses: two-space indent, one trailing newline."""
    return json.dumps(data, indent=2) + "\n"


def parse(text: str):
    """The catalog as a dict. A text that does not parse, or has a repeated key, is refused."""

    def no_duplicates(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                refuse("model_catalog.json: a key is repeated")
            out[key] = value
        return out

    try:
        data = json.loads(text, object_pairs_hook=no_duplicates)
    except ValueError:
        refuse("model_catalog.json does not parse")
    if not isinstance(data, dict) or not isinstance(data.get("models"), list):
        refuse("model_catalog.json: the top level has no models list")
    return data


def validate(args, today: str) -> tuple[dict, list]:
    """Every value checked with the repo's rules. Returns the values and the names that passed."""
    checks = []
    check_model(args.model)
    checks.append("model key")
    profile = check_profile(args.profile_id)
    checks.append("profile id (us. prefix, no ARN, no account number)")
    regions = check_regions(args.regions)
    checks.append("routed Regions (allowed list, us-east-1 included)")
    price_in = check_price(args.price_in, "price-in")
    checks.append("price in (above 0, at most PRICE_MAX)")
    price_out = check_price(args.price_out, "price-out")
    checks.append("price out (above 0, at most PRICE_MAX)")
    premium = check_premium(args.premium)
    checks.append("premium (0 to 1)")
    page = check_day(args.price_page_date, today, "price-page-date")
    checks.append("price page date (real, not future, at most 90 days old)")
    values = {
        "profile_id": profile,
        "price_in": price_in,
        "price_out": price_out,
        "premium": premium,
        "price_page_date": page,
        "regions": regions,
    }
    return values, checks


def plan(args, today: str, catalog: Path) -> tuple[str, str, list, tuple]:
    """The old text, the new text, the passing checks and the Regions. Refuses on any fault."""
    values, checks = validate(args, today)
    old_text = read_text(catalog)
    try:
        model_catalog.read_committed(catalog)
    except model_catalog.ConfigRefused as exc:
        refuse(f"the committed catalog does not load: {exc}")
    data = parse(old_text)
    if canonical(data) != old_text:
        refuse("model_catalog.json is not in the committed layout; edit it by hand")
    index = [i for i, row in enumerate(data["models"]) if row.get("id") == MODEL_KEY]
    if len(index) != 1:
        refuse(f"the catalog needs exactly one row for {MODEL_KEY}")
    row = data["models"][index[0]]
    if not args.replace:
        for field in ROW_FIELDS:
            if row.get(field) is not None:
                refuse(f"{field} is already set; pass --replace to change it")
    new_row = dict(row, **{field: values[field] for field in ROW_FIELDS})
    if args.canada_source is not None:
        wanted = args.canada_source == "true"
        if wanted != row["canada_source"] and not args.replace:
            refuse("canada_source differs from the committed value; pass --replace to change it")
        new_row["canada_source"] = wanted
    models = list(data["models"])
    models[index[0]] = new_row
    new_text = canonical(dict(data, models=models))
    return old_text, new_text, checks, values["regions"]


def write(catalog: Path, new_text: str):
    """Write through a temp file, load it with the repo's loader, then replace the catalog."""
    tmp = catalog.with_name(catalog.name + ".tmp")
    tmp.write_text(new_text, encoding="utf-8")
    try:
        model_catalog.read_committed(tmp)
    except model_catalog.ConfigRefused as exc:
        tmp.unlink()
        refuse(f"the written catalog does not load, nothing changed: {exc}")
    os.replace(tmp, catalog)


def next_steps(regions: tuple) -> str:
    return "\n".join(
        [
            "Next steps:",
            "1. Run: make eval-inv   (fake model, $0; read the last line).",
            "2. Run: PYTHONDONTWRITEBYTECODE=1 uv run --no-project --python 3.12 "
            "--with pytest==9.2.0 python -m pytest -q tools/ops",
            "3. Run: make verify   (report the summary line).",
            "4. Open the PR. Keep offered false (the eval step sets it).",
            "   Merge on the owner's word.",
            "5. Routed Regions for the role PR (not in the catalog): " + ",".join(regions),
        ]
    )


def main(argv=None, catalog: Path = CATALOG, today: str | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--model", required=True)
    parser.add_argument("--profile-id", required=True)
    parser.add_argument("--regions", required=True)
    parser.add_argument("--price-in", required=True)
    parser.add_argument("--price-out", required=True)
    parser.add_argument("--premium", required=True)
    parser.add_argument("--price-page-date", required=True)
    parser.add_argument("--canada-source", choices=("true", "false"))
    parser.add_argument("--replace", action="store_true", help="allow a set value to change")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="print the diff only (default)")
    mode.add_argument("--write", action="store_true", help="edit the catalog row")
    args = parser.parse_args(argv)
    now = today or utc_today()
    try:
        old_text, new_text, checks, regions = plan(args, now, catalog)
    except Refused as exc:
        print(f"model_facts: refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    diff = "".join(
        difflib.unified_diff(
            old_text.splitlines(keepends=True),
            new_text.splitlines(keepends=True),
            fromfile="a/console/cerberus_investigator/model_catalog.json",
            tofile="b/console/cerberus_investigator/model_catalog.json",
        )
    )
    if not args.write:
        print(diff or "no change")
        for name in checks:
            print(f"ok: {name}")
        print(f"routed Regions for the role step: {','.join(regions)}")
        print("--check: no file changed. Add --write to edit the catalog row.")
        return 0
    try:
        write(catalog, new_text)
    except Refused as exc:
        print(f"model_facts: refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    print(f"wrote the {MODEL_KEY} row of model_catalog.json (offered stays false)")
    print(next_steps(regions))
    return 0


if __name__ == "__main__":
    sys.exit(main())
