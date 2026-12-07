"""`make triage FINDING=<id>`: the local, fail-open triage command (ADR 0032 D8, ADR 0025 d5).

FAIL-OPEN: this command never blocks anything and never raises. Any problem (a bad id, no
tools, no model, no AWS, a refused gate) prints one line and exits 0. The eval harness is the
opposite: it fails closed. This command only helps an operator read a finding.

FINDING is a window id (like w07) of ~/.cerberus/e1-windows/$RUN_ID/windows.json. With RUN_ID,
TRIAGE_PROFILE_ID, TRIAGE_REGION and KELVORA_ATHENA_RESULTS_BUCKET set, it runs ONE
investigation with the five Athena tools and the capped Converse loop of `triage_loop` (the
same budget, kill switch, monthly ceiling and spend ledger as `triage_run`; the ledger must
already exist: `triage_run --live --init-ledger` creates it). It prints the validated answer
and the cost. It writes no answer record, so it never takes the place of an eval run. Without
any of those variables it says what is missing and runs nothing.
"""

import json
import os
import re
import sys
from datetime import UTC, datetime

FINDING_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}")
NOTHING = "Nothing was run."


def _investigate(finding, env, tools_factory, client_factory, now):
    """The text to print. Raises on any problem (the caller turns it into one line)."""
    from agent_eval import live
    from agent_eval.bedrock import ROLE_NAME, check_profile_id, check_region

    from . import triage_loop, triage_run, triage_windows

    run_id = env.get("RUN_ID", "")
    profile_id, region = env.get("TRIAGE_PROFILE_ID", ""), env.get("TRIAGE_REGION", "")
    if not (run_id and profile_id and region):
        return f"set RUN_ID, TRIAGE_PROFILE_ID and TRIAGE_REGION. {NOTHING}"
    run_id = triage_windows.check_run_id(run_id)
    check_profile_id(profile_id)
    check_region(region)
    windows = triage_windows.load_windows(run_id, home=live.ai_home(env))
    window = next((w for w in windows if w["id"] == finding), None)
    if window is None:
        return f"no window with this id in the windows file. {NOTHING}"
    ledger, kill_file = live.default_ledger(env), live.default_kill_file(env)
    if live.kill_switch_on(kill_file, env):
        return f"the kill switch is on. {NOTHING}"
    if not os.path.exists(ledger):
        return f"the spend ledger is missing (triage_run --live --init-ledger). {NOTHING}"
    prices = live.Prices()
    worst = round(triage_run.worst_case_usd(prices), 6)
    month = now().strftime("%Y-%m")
    if live.month_total(ledger, month) + worst > live.MONTHLY_CEILING_USD:
        return f"the monthly ceiling would break. {NOTHING}"
    tools = tools_factory(run_id) if tools_factory else triage_run.default_tools(run_id, env)
    client = (client_factory or triage_run.default_client)(profile_id, region, ROLE_NAME)
    row = {"date": now().strftime("%Y-%m-%d"), "sweep_id": run_id, "case_id": window["id"]}
    with live.ledger_lock(ledger):
        live.append_ledger(ledger, {**row, "kind": "reserve", "cost_usd": worst})
        try:
            outcome = triage_loop.investigate(client, window, tools)
        except Exception:  # fixed text; the worst case stays booked
            live.append_ledger(
                ledger, {**row, "kind": "settle", "cost_usd": 0.0, "booked": "worst_case_estimate"}
            )
            return "the investigation failed; the worst case is booked in the ledger."
        usage = outcome["usage"]
        cost = prices.cost(usage["input_tokens"], usage["output_tokens"])
        settle = round(round(cost, 6) - worst, 6)
        live.append_ledger(ledger, {**row, "kind": "settle", "cost_usd": settle, "booked": "usage"})
    check = outcome["validation"] or {}
    shown = {
        "window": window["id"],
        "status": outcome["status"],
        "stop_reason": outcome["stop_reason"],
        "answer": check.get("answer"),
        "issuer_cited": check.get("issuer_cited"),
        "start_cited": check.get("start_cited"),
        "numbers_dropped": check.get("numbers_dropped"),
        "usage": usage,
        "cost_usd": round(cost, 6),
    }
    return json.dumps(shown, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False)


def main(argv=None, *, env=None, tools_factory=None, client_factory=None, now=None):
    args = sys.argv[1:] if argv is None else argv
    env = os.environ if env is None else env
    now = (lambda: datetime.now(UTC)) if now is None else now
    try:
        finding = args[0] if args else ""
        if not FINDING_RE.fullmatch(finding):
            print(f"triage: give a finding id (make triage FINDING=<id>). {NOTHING}")
            return 0
        text = _investigate(finding, env, tools_factory, client_factory, now)
        print(f"triage: finding {finding}: {text}")
    except Exception:  # fail-open: never block the operator, never echo the message
        print(f"triage: not available. {NOTHING}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
