"""Rule health of the pipeline-status alert rules in AMP (plan 2026-11-28, step 4).

READ-ONLY. One signed GET each of the Prometheus rules and alerts APIs of the
`cerberus-platform` workspace, as `cerberus-admin` (needs `aps:ListRules` and
`aps:ListAlerts`). Prints every rule group and rule with health, state and last
error, then the firing alerts. Fails closed (exit 1) when:

  - a call does not reply HTTP 200, or a reply is oversized or does not parse;
  - AMP returns no rule group (the rule group is not loaded);
  - a rule's health is not `ok`, or its lastError is not empty;
  - a rule name in status.rules.yaml is missing in AMP, or AMP has an unknown one.

The signing and the workspace lookup are observability/status/aws_send.py. The
output holds no credential, no signed header, no account ID and no workspace ID
(the ID is masked). Run: make alerts-health
"""

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "status"))

import aws_send  # noqa: E402

RULES_FILE = HERE / "status.rules.yaml"
NAME_LINE = re.compile(
    r"""^\s*-\s*(?:alert|record):\s*(?:"([^"]+)"|'([^']+)'|([^\s#"']+))\s*(?:#.*)?$""", re.M
)
# Anything that can leak from an AWS error text or a reply body.
SENSITIVE = re.compile(r"arn:aws[^\s\"',;]*|\b\d{12}\b|ws-[0-9a-f-]{8,}")


def expected_names(path=RULES_FILE):
    """Rule names (alert and record) in the rules file, without a YAML parser."""
    return {
        double or single or bare
        for double, single, bare in NAME_LINE.findall(Path(path).read_text())
    }


def redact(text):
    """Remove ARNs, 12-digit runs (account IDs) and workspace IDs from a text."""
    return SENSITIVE.sub("<REDACTED>", str(text))


def _get(target, path, what):
    """Data of one signed GET as parsed JSON; raises AwsError on any failure."""
    status, reply = target.call("GET", target.base + path)
    if status == 403:
        raise aws_send.AwsError(
            f"{what}: HTTP 403, needs the aps:ListRules grant: root paste pending"
        )
    if status != 200:
        raise aws_send.AwsError(f"{what}: HTTP {status}: {redact(reply)[:200]}")
    if len(reply.encode("utf-8")) >= aws_send.READ_MAX:
        raise aws_send.AwsError(f"{what}: reply larger than {aws_send.READ_MAX} bytes")
    try:
        data = json.loads(reply)
        if data["status"] != "success":
            raise aws_send.AwsError(f"{what}: status {data['status']!r}")
        return data["data"]
    except (ValueError, KeyError, TypeError) as err:
        raise aws_send.AwsError(f"{what}: unreadable reply ({type(err).__name__})") from err


def evaluate(rules_data, alerts_data, expected):
    """Pure part. Returns (output lines, problem lines)."""
    lines, problems, found = [], [], set()
    try:
        groups = rules_data["groups"]
        if not groups:
            problems.append("no rule groups returned: the rule group is not loaded")
        for group in groups:
            lines.append(f"group {group['name']}")
            for rule in group["rules"]:
                name = str(rule["name"])
                found.add(name)
                health, state = rule.get("health"), rule.get("state", "-")
                error = rule.get("lastError") or ""
                lines.append(f"  {name}: health={health} state={state} lastError={error!r}")
                if health != "ok":
                    problems.append(f"rule {name}: health is {health!r}, not 'ok'")
                if error:
                    problems.append(f"rule {name}: lastError: {error}")
        firing = [a for a in alerts_data["alerts"] if a.get("state") == "firing"]
        lines.append(f"firing alerts: {len(firing)}")
        for alert in firing:
            labels = alert.get("labels", {})
            lines.append(
                f"  {labels.get('alertname', '?')} execution={labels.get('execution', '-')}"
            )
    except (KeyError, TypeError, AttributeError) as err:
        problems.append(f"unexpected reply shape ({type(err).__name__}: {err})")
    for name in sorted(expected - found):
        problems.append(f"rule {name} is in status.rules.yaml but missing in AMP")
    for name in sorted(found - expected):
        problems.append(f"rule {name} is in AMP but not in status.rules.yaml")
    return lines, problems


def run(session=None, rules_file=RULES_FILE, out=print):
    """Returns the exit code. `out` receives every printed line."""
    mask = None

    def say(text):
        text = text.replace(mask, "<WORKSPACE_ID>") if mask else text
        out(redact(text))

    try:
        target = aws_send.Target(session or aws_send.make_session())
    except aws_send.AwsError as err:
        # The message can hold the caller ARN: print the error type only.
        cause = type(err.__cause__).__name__ if err.__cause__ else "AwsError"
        say(f"FAIL: cannot reach the AMP workspace ({cause}); message withheld")
        return 1
    try:
        mask = target.base.rstrip("/").rsplit("/", 1)[-1]
        names = expected_names(rules_file)
        if not names:
            say(f"FAIL: no rule names parsed from {Path(rules_file).name}")
            return 1
        rules = _get(target, "api/v1/rules", "rules")
        alerts = _get(target, "api/v1/alerts", "alerts")
        lines, problems = evaluate(rules, alerts, names)
    except aws_send.AwsError as err:
        say(f"FAIL: {err}")
        return 1
    for line in lines:
        say(line)
    for problem in problems:
        say(f"FAIL: {problem}")
    say("alerts-health: FAIL" if problems else "alerts-health: all rules ok")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(run())
