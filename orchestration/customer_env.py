"""Print shell export lines for the customer-kelvora root, from `terraform output -json`.

Offline and read-only: it reads JSON on stdin and prints text. Use it as
    eval "$(make -s customer-env)"
Every value is checked against a strict pattern before it is printed, so an
unexpected output cannot put shell text into your terminal.
"""

import json
import re
import sys

BUCKET = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
URL = re.compile(r"^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$")
NAME = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")


def lines(outputs: dict) -> list[str]:
    def val(key: str):
        item = outputs.get(key)
        return item.get("value") if isinstance(item, dict) else None

    pairs: list[tuple[str, object, re.Pattern]] = []
    buckets = val("bucket_names")
    if not isinstance(buckets, dict):
        raise ValueError("output bucket_names is missing (run make customer-plan first)")
    for layer, var in (
        ("bronze", "KELVORA_BRONZE_BUCKET"),
        ("silver", "KELVORA_SILVER_BUCKET"),
        ("gold", "KELVORA_GOLD_BUCKET"),
        ("athena_results", "KELVORA_ATHENA_RESULTS_BUCKET"),
    ):
        pairs.append((var, buckets.get(layer), BUCKET))
    pairs.append(("API_URL", val("fraud_api_endpoint"), URL))
    pairs.append(("KELVORA_GLUE_DATABASE", val("glue_database"), NAME))
    pairs.append(("KELVORA_ATHENA_WORKGROUP", val("athena_workgroup"), NAME))

    out = []
    for var, value, pattern in pairs:
        if value is None:
            continue
        if not isinstance(value, str) or not pattern.match(value):
            raise ValueError(f"output for {var} has an unexpected shape")
        out.append(f"export {var}={value}")
    if not any(line.startswith("export KELVORA_BRONZE_BUCKET=") for line in out):
        raise ValueError("no bronze bucket in the outputs")
    return out


def main() -> int:
    try:
        outputs = json.load(sys.stdin)
        result = lines(outputs)
    except (ValueError, json.JSONDecodeError) as exc:
        print(f"customer_env: {exc}", file=sys.stderr)
        return 1
    print("\n".join(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
