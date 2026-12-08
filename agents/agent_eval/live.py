"""`python -m agent_eval.live`: the capped live model sweep (plan 14.3b-3, ADR 0025 d3, d6, d7).

DRY RUN BY DEFAULT: it prints the planned calls, the token estimate and the cost estimate,
and calls NOTHING (no client, no boto3, no STS). A live run needs BOTH `--live` and
`--max-usd N`. It is for the owner's laptop only. CI never runs it.

    PYTHONPATH=agents:console python -m agent_eval.live                          # dry run
    PYTHONPATH=agents:console python -m agent_eval.live --live --max-usd 0.25 \\
        --profile-id <the profile id from the console>

What the model sees: the review object only (findings and evidence), never the run record or
log text (see prompt.py). What is stored: parsed claims and metadata in
docs/eval/answers/<sweep-id>.json. No raw reply, no account id.

Hard caps, from the `usage` token counts that Converse returns:
- a per-sweep cap (default $0.25; a higher cap needs `--allow-higher-cap`);
- the monthly ceiling of $2 (ADR 0025 decision 7), read from ONE local ledger outside any
  checkout: `~/.cerberus/ai-spend.jsonl` (override: the directory in CERBERUS_AI_HOME). Every
  git worktree shares it, so the ceiling holds for the machine, not per worktree.
Before every call the code checks the kill switch (file `.ai-off` in the same directory, or the
environment variable CERBERUS_AI_OFF) and the caps with the worst-case cost of the next call.
It stops at the first breach, saves the partial sweep marked `incomplete`, and the scorer fails
closed on it.

UNVERIFIED: the prices below are the planner's assumptions, not a price page. The owner checks
the Bedrock price page, and may override them with --price-in, --price-out and --premium.
The profile id is also unverified and has no default.

The ledger fails closed: a missing ledger stops a live run unless `--init-ledger` creates it (a
header line only, in a directory of mode 0700; never on the dry run). Each call books a
worst-case "reserve" row BEFORE the call and a "settle" row after it (cost = actual minus
reserved, so the month total is the sum of all rows): a crash between the call and the write
leaves the worst case booked. A live sweep holds an exclusive lock on the ledger, so
a second live sweep refuses to start. A ledger error mid-sweep stops it (`ledger_error`).

Exit code: 0 on a dry run or a complete live sweep, 1 when the sweep stopped early or a case
has an error, 2 on a bad argument or setup (fail closed).
"""

import argparse
import contextlib
import fcntl
import json
import math
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

from cerberus_console import config, records

from cerberus_agents import review as review_core

from . import score
from .bedrock import BedrockClient, BedrockError, check_profile_id, make_runtime
from .cases import CaseError, load_cases, resolve_record
from .model_answerer import ModelAnswerer, ModelError
from .prompt import MAX_OUTPUT_TOKENS, SYSTEM_PROMPT, build_user_prompt

ROOT = Path(__file__).resolve().parents[2]
ANSWERS_DIR = ROOT / "docs" / "eval" / "answers"
KILL_ENV = "CERBERUS_AI_OFF"
HOME_ENV = "CERBERUS_AI_HOME"  # a directory; tests set it. Default: ~/.cerberus
LEDGER_NAME = "ai-spend.jsonl"
KILL_NAME = ".ai-off"


def ai_home(env=None):
    """The ONE directory for the ledger and the kill file, outside any git checkout."""
    env = os.environ if env is None else env
    override = env.get(HOME_ENV)
    return Path(override) if override else Path.home() / ".cerberus"


def default_ledger(env=None):
    return ai_home(env) / LEDGER_NAME


def default_kill_file(env=None):
    return ai_home(env) / KILL_NAME


def tilde(path):
    """The path with the home directory shown as `~` (for printing)."""
    path = Path(path)
    try:
        return "~/" + path.relative_to(Path.home()).as_posix()
    except ValueError:
        return path.as_posix()


DEFAULT_REPEATS = 3
DEFAULT_CAP_USD = 0.25
CAP_WITHOUT_FLAG_USD = 0.25
MONTHLY_CEILING_USD = 2.0  # ADR 0025 decision 7
# ADR 0032 amendment 2026-12-07 (second model row): the AI ceiling is $3 for 2026-12 only.
DECEMBER_CEILING_MONTH = "2026-12"
DECEMBER_CEILING_USD = 3.0


def ceiling_for(month):
    """The monthly AI ceiling in USD for a `YYYY-MM` month: $3 for 2026-12, $2 for any other."""
    return DECEMBER_CEILING_USD if month == DECEMBER_CEILING_MONTH else MONTHLY_CEILING_USD


EXPECTED_OUTPUT_TOKENS = 150  # per case; to be measured by the first live sweep
CHARS_PER_TOKEN = 2.5  # a conservative guess (more tokens than the real count); unverified

# UNVERIFIED: the planner's assumed prices (plan 2026-11-29 section 3), not from a price page.
DEFAULT_PRICE_IN = 1.0  # USD per million input tokens. UNVERIFIED.
DEFAULT_PRICE_OUT = 5.0  # USD per million output tokens. UNVERIFIED.
DEFAULT_PREMIUM = 0.10  # the Bedrock premium, a fraction. UNVERIFIED.
UNVERIFIED_NOTE = "UNVERIFIED: the prices are assumptions; the owner checks the Bedrock price page"

SCHEMA = 1
LEDGER_HEADER = {"ledger_header": "cerberus-ai-spend", "schema": 2}  # 2: reserve + settle


class LiveError(ValueError):
    """A bad argument, ledger or setup. Raised before any call; never a pass."""


class Prices:
    def __init__(
        self, price_in=DEFAULT_PRICE_IN, price_out=DEFAULT_PRICE_OUT, premium=DEFAULT_PREMIUM
    ):
        for name, value in (("price-in", price_in), ("price-out", price_out), ("premium", premium)):
            if isinstance(value, bool) or not isinstance(value, int | float):
                raise LiveError(f"--{name} must be a number")
            if not math.isfinite(value) or value < 0:
                raise LiveError(f"--{name} must be a finite number, 0 or more")
        self.price_in, self.price_out, self.premium = (
            float(price_in),
            float(price_out),
            float(premium),
        )

    def cost(self, tokens_in, tokens_out):
        base = (tokens_in * self.price_in + tokens_out * self.price_out) / 1_000_000
        return base * (1 + self.premium)

    def as_dict(self):
        return {
            "input_usd_per_million": self.price_in,
            "output_usd_per_million": self.price_out,
            "premium": self.premium,
            "unverified": True,
        }


# ---- the plan (dry run) -----------------------------------------------------------------


def estimate_input_tokens(review_obj):
    text = SYSTEM_PROMPT + build_user_prompt(review_obj)
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def _review_objects(cases, runs_dir):
    baseline = records.load(runs_dir).records
    return [
        (case, review_core.review(resolve_record(case, runs_dir), baseline))
        for case in sorted(cases, key=lambda c: c["case_id"])
    ]


def plan(cases, runs_dir, repeats, prices):
    """The planned calls and the estimates (plain data). Reads local files only."""
    objs = _review_objects(cases, runs_dir)
    in_each = [estimate_input_tokens(obj) for _case, obj in objs]
    calls = len(objs) * repeats
    tokens_in = sum(in_each) * repeats
    return {
        "cases": len(objs),
        "repeats": repeats,
        "calls": calls,
        "input_tokens": tokens_in,
        "expected_output_tokens": calls * EXPECTED_OUTPUT_TOKENS,
        "max_output_tokens": calls * MAX_OUTPUT_TOKENS,
        "expected_cost": prices.cost(tokens_in, calls * EXPECTED_OUTPUT_TOKENS),
        "worst_case_cost": prices.cost(tokens_in, calls * MAX_OUTPUT_TOKENS),
        "next_call_max_cost": [prices.cost(n, MAX_OUTPUT_TOKENS) for n in in_each],
    }


def plan_text(p, prices, cap, month_spent, ledger=None, ceiling=MONTHLY_CEILING_USD):
    return "\n".join(
        [
            "agent_eval.live: DRY RUN (no call made, no boto3, no STS)",
            f"  planned calls: {p['calls']} ({p['cases']} cases x {p['repeats']} repeats)",
            f"  input tokens (estimate): {p['input_tokens']}",
            f"  output tokens: about {p['expected_output_tokens']} expected "
            f"({EXPECTED_OUTPUT_TOKENS} per call, to be measured); at most "
            f"{p['max_output_tokens']} (maxTokens {MAX_OUTPUT_TOKENS})",
            f"  cost estimate: ${p['expected_cost']:.4f} expected, "
            f"${p['worst_case_cost']:.4f} worst case",
            f"  prices (UNVERIFIED): ${prices.price_in:g} in and ${prices.price_out:g} out per "
            f"million tokens, +{prices.premium:.0%} Bedrock premium",
            f"  per-sweep cap: ${cap:.2f}; monthly ceiling: ${ceiling:.2f}; "
            f"spent this month (ledger): ${month_spent:.4f}",
            f"  ledger: {tilde(ledger) if ledger else tilde(default_ledger())}",
            f"  {UNVERIFIED_NOTE}",
            "  to run live: --live --max-usd N --profile-id <id> (the profile id is unverified)",
        ]
    )


# ---- the ledger and the gates -----------------------------------------------------------


def month_total(ledger_path, month):
    """The sum of cost_usd in the ledger lines of `month` (YYYY-MM). Bad line: LiveError.

    Rows: no kind (a plain cost), "reserve" (a worst case, before a call) and "settle" (actual
    minus reserved, so it may be negative). The month total is the sum of all rows.
    """
    path = Path(ledger_path)
    if not path.exists():
        return 0.0  # the callers of a live run check the file first (fail closed)
    total = 0.0
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, ValueError) as exc:
        raise LiveError(f"cannot read the spend ledger: {type(exc).__name__}") from exc
    for line in lines:
        if not line.strip():
            continue
        try:
            row = json.loads(line)
            if row == LEDGER_HEADER:
                continue
            cost, date, kind = row["cost_usd"], row["date"], row.get("kind")
            ok = (
                isinstance(date, str)
                and kind in (None, "reserve", "settle")
                and isinstance(cost, int | float)
                and not isinstance(cost, bool)
            )
            if not ok or not math.isfinite(cost) or (cost < 0 and kind != "settle"):
                raise ValueError
        except (ValueError, KeyError, TypeError) as exc:
            raise LiveError(
                "the spend ledger has a bad line; fix or move it before a live run"
            ) from exc
        if date.startswith(month):
            total += cost
    return total


def append_ledger(ledger_path, row):
    path = Path(ledger_path)  # the directory exists: only --init-ledger creates it
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(row, sort_keys=True, allow_nan=False) + "\n")


def init_ledger(ledger_path):
    """Create the ledger with the header line only. Never overwrites a file.

    A new directory gets mode 0700. Only a live run with --init-ledger calls this.
    """
    path = Path(ledger_path)
    try:
        if not path.parent.exists():
            path.parent.mkdir(parents=True)
            os.chmod(path.parent, 0o700)
        with path.open("x", encoding="utf-8") as handle:
            handle.write(json.dumps(LEDGER_HEADER, sort_keys=True) + "\n")
    except FileExistsError:
        pass
    except OSError as exc:
        raise LiveError(f"cannot create the spend ledger: {type(exc).__name__}") from exc


@contextlib.contextmanager
def ledger_lock(ledger_path):
    """An exclusive, non-blocking lock on the ledger for a whole live sweep."""
    try:
        handle = Path(ledger_path).open("a", encoding="utf-8")
    except OSError as exc:
        raise LiveError(f"cannot open the spend ledger: {type(exc).__name__}") from exc
    try:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise LiveError("another live sweep holds the spend ledger: no call made") from exc
        yield
    finally:
        handle.close()  # closing releases the lock


def kill_switch_on(kill_file, env):
    return bool(env.get(KILL_ENV)) or Path(kill_file).exists()


def next_sweep_id(out_dir, day):
    """`YYYYMMDD-NN`: the date and a counter over the files already there. No secret."""
    out_dir = Path(out_dir)
    n = 1
    while (out_dir / f"{day}-{n:02d}.json").exists():
        n += 1
    return f"{day}-{n:02d}"


# ---- the sweep --------------------------------------------------------------------------


def run_sweep(
    cases,
    runs_dir,
    client,
    prices,
    *,
    repeats=DEFAULT_REPEATS,
    cap_usd=DEFAULT_CAP_USD,
    ledger_path=None,
    kill_file=None,
    env=None,
    now=None,
    sweep_id="",
    profile_id="",
):
    """Run the sweep. Returns the stored-answers dict (never raises on a stop or a bad reply)."""
    env = os.environ if env is None else env
    ledger_path = default_ledger(env) if ledger_path is None else ledger_path
    kill_file = default_kill_file(env) if kill_file is None else kill_file
    now = (lambda: datetime.now(UTC)) if now is None else now
    objs = _review_objects(cases, runs_dir)
    answerer = ModelAnswerer(client)
    sweep_cost, stop = 0.0, None
    measured = {}  # case_id -> input tokens measured in an earlier repeat
    out_repeats = []
    try:
        for repeat in range(1, repeats + 1):
            entry = {"repeat": repeat, "answers": {}, "errors": {}, "calls": {}}
            out_repeats.append(entry)
            for case, obj in objs:
                cid = case["case_id"]
                est_in = max(estimate_input_tokens(obj), measured.get(cid, 0))
                est = round(prices.cost(est_in, MAX_OUTPUT_TOKENS), 6)
                month_now = now().strftime("%Y-%m")
                if kill_switch_on(kill_file, env):
                    stop = "kill_switch"
                elif sweep_cost + est > cap_usd:
                    stop = "sweep_cap"
                elif month_total(ledger_path, month_now) + est > ceiling_for(month_now):
                    stop = "monthly_ceiling"
                if stop:
                    break
                day = now().strftime("%Y-%m-%d")
                row = {"date": day, "sweep_id": sweep_id, "repeat": repeat, "case_id": cid}
                # Book the worst case BEFORE the call: a crash after it leaves this booked.
                append_ledger(ledger_path, {**row, "kind": "reserve", "cost_usd": est})
                answerer.last_usage = None
                tokens, cost, error, halt = None, est, None, None
                try:
                    claims = answerer(obj, case)
                    tokens = answerer.last_usage
                    cost = prices.cost(*tokens)
                    entry["answers"][cid] = claims
                except ModelError:
                    tokens = answerer.last_usage  # the call worked; the reply did not
                    cost = prices.cost(*tokens)
                    error = "bad_reply"
                except BedrockError:
                    # usage unknown: book the worst case. The session may have expired: stop.
                    error, halt = "client_error", "client_error"
                except KeyboardInterrupt:
                    error, halt = "interrupted", "interrupted"
                except Exception:  # e.g. RecursionError on a deeply nested reply; no echo
                    tokens = answerer.last_usage  # None when the call itself did not finish
                    cost = prices.cost(*tokens) if tokens else est
                    error, halt = "internal_error", "internal_error"
                if tokens:
                    measured[cid] = max(measured.get(cid, 0), tokens[0])
                if error:
                    entry["errors"][cid] = error
                sweep_cost += cost
                entry["calls"][cid] = {
                    "input_tokens": tokens[0] if tokens else None,
                    "output_tokens": tokens[1] if tokens else None,
                    "cost_usd": round(cost, 6),
                }
                append_ledger(
                    ledger_path,
                    {
                        **row,
                        "kind": "settle",
                        "input_tokens": tokens[0] if tokens else None,
                        "output_tokens": tokens[1] if tokens else None,
                        "cost_usd": round(round(cost, 6) - est, 6),  # actual minus reserved
                        "booked": "usage" if tokens else "worst_case_estimate",
                    },
                )
                if halt:
                    stop = halt
                    break
            if stop:
                break
    except KeyboardInterrupt:
        stop = "interrupted"  # Ctrl-C between calls
    except (LiveError, OSError):
        stop = "ledger_error"  # a bad line or a failed write: stop, keep the partial sweep
    if stop is None and any(r["errors"] for r in out_repeats):
        stop = "repeat_errors"
    return {
        "schema": SCHEMA,
        "sweep_id": sweep_id,
        "date_utc": now().strftime("%Y-%m-%d"),
        "model_id": profile_id,
        "repeats_planned": repeats,
        "incomplete": stop is not None or len(out_repeats) < repeats or _short(out_repeats, objs),
        "stop_reason": stop,
        "prices": prices.as_dict(),
        "total_cost_usd": round(sweep_cost, 6),
        "repeats": out_repeats,
    }


def _short(out_repeats, objs):
    """True when a repeat has fewer calls than cases (the run stopped inside it)."""
    return any(len(r["calls"]) < len(objs) for r in out_repeats)


def write_answers(data, out_dir=ANSWERS_DIR):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{data['sweep_id']}.json"
    text = json.dumps(data, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    path.write_text(text, encoding="utf-8")
    return path


# ---- scoring a stored sweep file --------------------------------------------------------


def is_sweep_file(data):
    return isinstance(data, dict) and "sweep_id" in data


def score_sweep_file(data, cases=None, runs_dir=None):
    """Score each repeat separately (run_answers, repeats=1). Fails closed: ScoreError.

    An incomplete sweep, a repeat with an error, or a missing repeat is never scored.
    """
    if data.get("incomplete") is not False:
        raise score.ScoreError("the sweep is incomplete (a partial sweep): not scored")
    reps = data.get("repeats")
    if not isinstance(reps, list) or not reps or len(reps) != data.get("repeats_planned"):
        raise score.ScoreError("the sweep file has a missing or wrong number of repeats")
    reports = []
    for rep in reps:
        if (
            not isinstance(rep, dict)
            or rep.get("errors")
            or not isinstance(rep.get("answers"), dict)
        ):
            raise score.ScoreError("a repeat has an error or no answers: not scored")
        reports.append(
            score.run_answers(
                rep["answers"], cases, runs_dir, repeats=1, incomplete=data["incomplete"]
            )
        )
    return summarise(reports)


def _spread(values):
    return {"min": min(values), "max": max(values), "mean": round(sum(values) / len(values), 3)}


def summarise(reports):
    """Min, max and mean over repeats of the sum, the false findings and the validity.

    The three-way split is listed per repeat. It is never averaged.
    """
    return {
        "repeats": len(reports),
        "bar_passed": sum(1 for r in reports if r["bar"]["passed"]),
        "incidents_found": _spread([r["incidents"]["found"] for r in reports]),
        "false_findings": _spread([r["clean"]["false_findings"] for r in reports]),
        "citation_validity": _spread([r["citations"]["validity"] for r in reports]),
        "splits": [
            {
                "detected": r["incidents"]["detected"],
                "symptom_only": r["incidents"]["symptom_only"],
                "correct_negative": r["incidents"]["correct_negative"],
            }
            for r in reports
        ],
        "passed": all(r["bar"]["passed"] for r in reports),
    }


def summary_markdown(s):
    def row(name, v):
        return f"| {name} | {v['min']} | {v['max']} | {v['mean']} |"

    lines = [
        "# Model sweep, scored per repeat (answerer: stored answers)",
        "",
        f"Result: **{'PASS' if s['passed'] else 'FAIL'}**: the ADR 0025 bar passed in "
        f"{s['bar_passed']} of {s['repeats']} repeats.",
        "",
        "| Metric | Min | Max | Mean |",
        "| --- | --- | --- | --- |",
        row("Incidents found (sum of the three counts)", s["incidents_found"]),
        row("False findings on clean runs", s["false_findings"]),
        row("Cited-claim validity", s["citation_validity"]),
        "",
        "The three-way split per repeat (never averaged):",
        "",
    ]
    for n, sp in enumerate(s["splits"], 1):
        lines.append(
            f"- repeat {n}: detected {sp['detected']}, symptom only {sp['symptom_only']}, "
            f"correct negative {sp['correct_negative']}"
        )
    lines += [
        "",
        "This tests faithfulness to the rules' findings, not detection. It is circular: do not",
        "quote it as accuracy. n is 17 cases, so the spread is noisy.",
        "",
    ]
    return "\n".join(lines)


# ---- the command ------------------------------------------------------------------------


def parse_args(argv):
    parser = argparse.ArgumentParser(prog="python -m agent_eval.live", description=__doc__)
    parser.add_argument(
        "--live", action="store_true", help="really call the model (default: dry run)"
    )
    parser.add_argument(
        "--max-usd", type=float, default=None, help="per-sweep cap; needed with --live"
    )
    parser.add_argument(
        "--init-ledger",
        action="store_true",
        help="with --live: create a missing spend ledger (header only; directory mode 0700)",
    )
    parser.add_argument("--allow-higher-cap", action="store_true", help="allow a cap above $0.25")
    parser.add_argument("--repeats", type=int, default=DEFAULT_REPEATS)
    parser.add_argument(
        "--profile-id", default=None, help="the inference profile id; needed with --live"
    )
    parser.add_argument(
        "--price-in", type=float, default=DEFAULT_PRICE_IN, help="USD per M input, UNVERIFIED"
    )
    parser.add_argument(
        "--price-out", type=float, default=DEFAULT_PRICE_OUT, help="USD per M output, UNVERIFIED"
    )
    parser.add_argument(
        "--premium", type=float, default=DEFAULT_PREMIUM, help="Bedrock premium, UNVERIFIED"
    )
    return parser, parser.parse_args(argv)


def check_cap(args):
    """The per-sweep cap in USD, or LiveError. --live needs an explicit --max-usd."""
    if args.live and args.max_usd is None:
        raise LiveError("--live needs --max-usd N")
    cap = DEFAULT_CAP_USD if args.max_usd is None else args.max_usd
    if not math.isfinite(cap) or cap <= 0:
        raise LiveError("--max-usd must be a finite number above 0")
    if cap > CAP_WITHOUT_FLAG_USD and not args.allow_higher_cap:
        raise LiveError(f"--max-usd above ${CAP_WITHOUT_FLAG_USD:.2f} needs --allow-higher-cap")
    return cap


def main(
    argv=None,
    *,
    client_factory=None,
    ledger_path=None,
    kill_file=None,
    out_dir=ANSWERS_DIR,
    env=None,
    now=None,
):
    parser, args = parse_args(argv)
    ledger_path = default_ledger(env) if ledger_path is None else ledger_path
    kill_file = default_kill_file(env) if kill_file is None else kill_file
    now = (lambda: datetime.now(UTC)) if now is None else now
    try:
        if isinstance(args.repeats, bool) or not 1 <= args.repeats <= score.MAX_REPEATS:
            raise LiveError(f"--repeats must be from 1 to {score.MAX_REPEATS}")
        cap = check_cap(args)
        prices = Prices(args.price_in, args.price_out, args.premium)
        cases = load_cases()
        p = plan(cases, config.RUNS_DIR, args.repeats, prices)
        month = now().strftime("%Y-%m")
        spent = month_total(ledger_path, month)
        if not args.live:
            print(plan_text(p, prices, cap, spent, ledger_path, ceiling_for(month)))
            if not Path(ledger_path).exists():
                print("  ledger missing: a live run needs --init-ledger (nothing created now)")
            return 0
        if args.profile_id is None:
            raise LiveError("--live needs --profile-id (no default; the owner sets it)")
        check_profile_id(args.profile_id)
        if kill_switch_on(kill_file, os.environ if env is None else env):
            raise LiveError("the kill switch is on (.ai-off or CERBERUS_AI_OFF): no call made")
        if spent >= ceiling_for(month):
            raise LiveError("the monthly ceiling is already reached: no call made")
        if not Path(ledger_path).exists():
            if not args.init_ledger:
                raise LiveError(
                    "the spend ledger is missing: no call made (--init-ledger creates it)"
                )
            init_ledger(ledger_path)
        stack = contextlib.ExitStack()
        stack.enter_context(ledger_lock(ledger_path))
    except (LiveError, BedrockError, CaseError) as exc:
        print(f"live sweep refused: {exc}", file=sys.stderr)
        return 2
    try:
        try:
            spent = month_total(ledger_path, month)  # again, now under the lock
            if spent >= ceiling_for(month):
                raise LiveError("the monthly ceiling is already reached: no call made")
            factory = client_factory or (lambda pid: BedrockClient(make_runtime(), pid))
            client = factory(args.profile_id)
        except (LiveError, BedrockError) as exc:
            print(f"live sweep refused: {exc}", file=sys.stderr)
            return 2
        return _live_run(
            args, cases, client, prices, p, cap, spent, ledger_path, kill_file, out_dir, env, now
        )
    finally:
        stack.close()


def _live_run(
    args, cases, client, prices, p, cap, spent, ledger_path, kill_file, out_dir, env, now
):
    ceiling = ceiling_for(now().strftime("%Y-%m"))
    print(plan_text(p, prices, cap, spent, ledger_path, ceiling))
    sweep_id = next_sweep_id(out_dir, now().strftime("%Y%m%d"))
    data = run_sweep(
        cases, config.RUNS_DIR, client, prices,
        repeats=args.repeats, cap_usd=cap, ledger_path=ledger_path, kill_file=kill_file,
        env=env, now=now, sweep_id=sweep_id, profile_id=args.profile_id,
    )  # fmt: skip
    path = write_answers(data, out_dir)
    if data["stop_reason"] == "ledger_error":
        print(
            "the spend ledger failed during the sweep: it stopped; the partial sweep is "
            "saved as incomplete",
            file=sys.stderr,
        )
    errors = sum(len(r["errors"]) for r in data["repeats"])
    print(
        f"sweep {sweep_id}: cost ${data['total_cost_usd']:.4f}, errors {errors}, "
        f"{'INCOMPLETE (' + str(data['stop_reason']) + ')' if data['incomplete'] else 'complete'}"
    )
    print(f"wrote {path.name} in the answers folder (parsed claims only)")
    return 1 if data["incomplete"] or errors else 0


if __name__ == "__main__":
    sys.exit(main())
