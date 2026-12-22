"""Check a customer-kelvora plan for residency (ADR 0032 Decision 6).

Reads the output of `terraform show -json <planfile>` (a file path, or stdin when
the path is - or missing) and exits 1 when:

- the root has any provider configuration other than one `aws` (no alias, region
  ca-central-1) and the local `archive` provider;
- a planned resource uses another provider;
- a planned resource that is not a known global type holds an ARN in another
  Region.

It prints resource addresses and rule names only, never a value, so an account ID
cannot reach a log.

Usage: terraform show -json plan.out | python3 orchestration/customer_plan_check.py
"""

import json
import re
import sys

REGION = "ca-central-1"
# `archive` zips a local file: it has no Region and calls no AWS API.
ALLOWED_PROVIDERS = {"aws", "archive"}

# The only global exceptions, each with its reason. They skip the ARN scan: the
# budget and IAM roles are not tied to a Region.
GLOBAL_TYPES = {
    "aws_budgets_budget": "Budgets is a global billing service",
    "aws_iam_role": "IAM is a global service",
}
# The agent policy names Bedrock ARNs in the profile's source and routed Regions
# on purpose (ADR 0032 Decision 8). The exemption covers ARNs whose service field
# is bedrock only; an ARN of any other service in another Region fails.
BEDROCK_ONLY_TYPES = {"aws_iam_role_policy": "Bedrock inference profile and model ARNs"}

ARN_REGION = re.compile(r"arn:[a-z-]+:([a-z0-9-]+):([a-z0-9-]*):")


def resources(module):
    yield from module.get("resources", [])
    for child in module.get("child_modules", []):
        yield from resources(child)


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def check(plan):
    problems = []

    configs = plan.get("configuration", {}).get("provider_config", {})
    for key, cfg in configs.items():
        name = cfg.get("name", key)
        if name not in ALLOWED_PROVIDERS:
            problems.append(f"provider {name}: not allowed")
        if cfg.get("alias") or "." in key:
            problems.append(f"provider {key}: an alias is a second provider")
    aws = [c for c in configs.values() if c.get("name") == "aws"]
    if len(aws) != 1:
        problems.append(f"expected exactly one aws provider, found {len(aws)}")
    else:
        region = aws[0].get("expressions", {}).get("region", {}).get("constant_value")
        if region != REGION:
            problems.append(f"aws provider region is not the literal {REGION}")

    planned = plan.get("planned_values", {}).get("root_module", {})
    for res in resources(planned):
        address = res.get("address", "?")
        if res.get("provider_name", "").rsplit("/", 1)[-1] not in ALLOWED_PROVIDERS:
            problems.append(f"{address}: provider is not allowed")
        if res.get("type") in GLOBAL_TYPES:
            continue
        for text in strings(res.get("values", {})):
            for service, found in ARN_REGION.findall(text):
                if res.get("type") in BEDROCK_ONLY_TYPES and service == "bedrock":
                    continue
                if found and found != REGION:
                    problems.append(f"{address}: an ARN in another Region")
    return problems


def main(argv):
    path = argv[1] if len(argv) > 1 else "-"
    handle = sys.stdin if path == "-" else open(path, encoding="utf-8")
    with handle:
        plan = json.load(handle)
    problems = check(plan)
    for line in problems:
        print(f"FAIL {line}")
    if problems:
        return 1
    print("customer_plan_check ok: one aws provider, ca-central-1, no ARN in another Region")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
