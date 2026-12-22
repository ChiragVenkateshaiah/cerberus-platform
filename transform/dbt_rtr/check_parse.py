"""18.6: assert the parsed E1 rtr project (target/manifest.json) holds what it should.

Run after `dbt parse` by check_parse.sh. Exit 0 and one line on success, exit 1 and the
differences on failure. Reads only the manifest next to this file.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

MODELS = {
    "rtr_events",
    "fct_rtr_payments",
    "fct_rtr_participant_day",
    "fct_rtr_reconciliation",
    "fct_rtr_debtor_profile",
}
SINGULAR = {
    "assert_rtr_event_formats",
    "assert_rtr_uetr_consistent",
    "assert_rtr_status_rules",
}


def main() -> int:
    manifest = json.loads((HERE / "target" / "manifest.json").read_text(encoding="utf-8"))
    nodes = manifest["nodes"].values()
    models = {n["name"] for n in nodes if n["resource_type"] == "model"}
    singular = {
        n["name"]
        for n in nodes
        if n["resource_type"] == "test" and n.get("original_file_path", "").startswith("tests/")
    }
    sources = {s["name"] for s in manifest["sources"].values()}
    problems = []
    if models != MODELS:
        problems.append(
            f"models differ: extra {sorted(models - MODELS)} missing {sorted(MODELS - models)}"
        )
    if singular != SINGULAR:
        problems.append(f"singular tests differ: {sorted(singular ^ SINGULAR)}")
    if sources != {"bronze_rtr_events"}:
        problems.append(f"sources differ: {sorted(sources)}")
    silver = next(n for n in manifest["nodes"].values() if n["name"] == "rtr_events")
    cfg = silver["config"]
    for key, want in (
        ("materialized", "incremental"),
        ("incremental_strategy", "merge"),
        ("unique_key", "event_id"),
        ("table_type", "iceberg"),
    ):
        if cfg.get(key) != want:
            problems.append(f"rtr_events config {key} is {cfg.get(key)!r}, want {want!r}")
    if problems:
        print("\n".join(problems))
        return 1
    print(f"check_parse: {len(models)} models, {len(singular)} singular tests, 1 source")
    return 0


if __name__ == "__main__":
    sys.exit(main())
