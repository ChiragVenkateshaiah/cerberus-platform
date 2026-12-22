"""`python -m triage.triage_run`: the capped triage run over the windows of one run id (18.8).

DRY RUN BY DEFAULT: it prints the planned investigations, the worst-case tokens and cost, and
calls NOTHING (no client, no STS, no boto3 import). A live run needs BOTH `--live` and
`--max-usd N`, plus `--profile-id` and `--region` (no defaults: the owner sets them). It is for
the owner's laptop only. CI never runs it.

    PYTHONPATH=agents:console:transform/rtr python -m triage.triage_run --run-id <id>   # dry run
    PYTHONPATH=agents:console:transform/rtr python -m triage.triage_run --run-id <id> --live \\
        --max-usd 1.25 --allow-higher-cap --profile-id <id> --region <region>
    ... --repeat                       # the temperature-0 repeat on 5 windows
    ... --limit 2                      # only the first 2 pending windows (1 to 8; dev runs only)
    ... --row secondary                # the second model row (first pass only, see below)

What is stored: one record per window in ~/.cerberus/e1-answers/<run_id>/<window_id>.json (the
repeat in a `repeat/` folder): status, the parsed answer, the tool transcript and the token
usage. A window that already has a record is NEVER run again, a stopped one included (ADR 0032
Decision 9: stopped = miss, no best-of-N). A resume runs only the windows with no record.

Cost and abort reuse agent_eval.live: the one local ledger (`ai-spend.jsonl`, reserve then
settle per investigation), the kill switch (`.ai-off` or CERBERUS_AI_OFF), the monthly ceiling
and the per-run cap. Each investigation is capped at 20,000 tokens in and 1,500 out (Decision
10). The prices are UNVERIFIED planner assumptions (see agent_eval.live). The first client
or internal error stops the run, and its window is saved as `stopped` (reason
`client_error`) so a resume never runs it again. The Athena tools (PR B) need the environment
variable KELVORA_ATHENA_RESULTS_BUCKET and the role cerberus-kelvora-triage-agent; a live run
without the bucket variable refuses to start (fail closed, before any AWS call).

FREEZE GATE (18.8 PR C): run ids that start with `e1-dev-` are the dev runs: always allowed, the
gate only prints the freeze status. Any other run id is the sealed run: a live call needs
FROZEN.json in state `frozen`, a fresh recompute equal to it, the chosen row (--row, default
primary) listed in it, and --profile-id and --region equal to that row's entry. Otherwise the
run exits 2 with fixed text, before any client call and
before any ledger write. --repeat and --limit are for dev run ids only. A dry run only prints
the status. The gate trusts the `state` field and does not check the git tag: the CI tag check
(orchestration/check_freeze_tag.sh) is the lock, and it binds only after the tag exists.

SECOND MODEL ROW (ADR 0032 amendment 2026-12-07): `--row primary|secondary` (default primary).
The primary records stay in ~/.cerberus/e1-answers/<run_id>/. The secondary row writes to
~/.cerberus/e1-answers/<run_id>/row-secondary/, so the two rows never share a record. The
secondary row is the first pass only: --repeat is refused. Its run cap is at most $1.00 (a
higher --max-usd is refused). The same prompt, tools, scorer and windows are used. A stopped
secondary row keeps the rule above: a window with a stopped record, or with no record, is a miss
(triage_report.fill_missing makes a stopped record, "not_run", for a window that never ran).
The Ergo smoke on e1-dev-* windows before the freeze needs no listing in FROZEN.json. The monthly
ceiling is live.ceiling_for(month): $3 for 2026-12 and $2 for any other month.
PRICES AND CAP: a sealed run takes price_in, price_out and premium from the FROZEN.json row
of --row, and its cap is the smaller of --max-usd and the row's max_usd (the run prints a
clamp line). A --price-* flag that differs from the row is refused. A dev run keeps the
Haiku defaults for the primary row; --row secondary on a dev id needs all three --price-*
flags given (the Haiku defaults are refused).

Exit code: 0 on a dry run or a complete live run, 1 when the run stopped early, 2 on a bad
argument or setup (fail closed).
"""

import argparse
import contextlib
import json
import os
import stat
import sys
from datetime import UTC, datetime
from pathlib import Path

from agent_eval import live
from agent_eval.bedrock import (
    BedrockClient,
    BedrockError,
    check_profile_id,
    check_region,
    make_runtime,
)

from . import triage_loop, triage_windows
from .athena_reader import ROLE_NAME as TRIAGE_ROLE_NAME  # the E1 role in the customer root

SCHEMA = 1
REPEAT_DIR = "repeat"
LATENCY_DIR = "latency"  # a sidecar folder inside each answers folder (row or repeat); not a record
LATENCY_MAX_MS = 3_600_000
LATENCY_MAX_MODEL_CALLS = 6
LATENCY_MAX_TOOL_CALLS = 18
LATENCY_KEY_CHARS = 40
DEV_PREFIX = "e1-dev-"
MAX_LIMIT = 8
ROWS = ("primary", "secondary")
ROW_DIR = {"secondary": "row-secondary"}  # the primary has no sub folder (its path is unchanged)


class ToolsUnavailable(RuntimeError):
    """The Athena tools cannot start (no bucket variable, no role). A live run refuses to start."""


def answers_dir(run_id, env=None, row="primary"):
    base = live.ai_home(env) / "e1-answers" / triage_windows.check_run_id(run_id)
    return base / ROW_DIR[row] if row in ROW_DIR else base


def is_dev(run_id):
    return run_id.startswith(DEV_PREFIX)


def check_limit(limit):
    if limit is not None and not 1 <= limit <= MAX_LIMIT:
        raise live.LiveError(f"--limit must be from 1 to {MAX_LIMIT}")
    return limit


def freeze_gate(run_id, args, root=None):
    """(status line, refusal text or None) of the freeze gate. Imports freeze lazily."""
    try:
        from . import freeze
    except ImportError:  # rtr_tools needs transform/rtr
        line = "freeze: status unavailable (put transform/rtr on PYTHONPATH)"
        return line, "the freeze status is unavailable"
    root = freeze.ROOT if root is None else root
    line = freeze.status_text(root)
    if is_dev(run_id):
        return line, None
    try:
        doc = freeze.load(root)
        if doc["state"] != freeze.FROZEN:
            return line, "the prompt is not frozen (state is not frozen)"
        if freeze.drift(doc, root):
            return line, "the frozen hashes do not match the files (drift)"
        freeze.check_profile(doc, args.profile_id, args.region, args.row)
    except freeze.FreezeError as exc:
        return line, str(exc)
    return line, None


def worst_case_usd(prices):
    return prices.cost(triage_loop.MAX_IN_TOKENS, triage_loop.MAX_OUT_TOKENS)


def pending(windows, directory, only_ids=None):
    """The windows with no record yet, in file order. A stopped window has a record."""
    directory = Path(directory)
    return [
        w
        for w in windows
        if (only_ids is None or w["id"] in only_ids)
        and not (directory / f"{w['id']}.json").exists()
    ]


def write_record(directory, record):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = directory / f"{record['window_id']}.json"
    text = json.dumps(record, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)
    return path


def _ms(value):
    """An int milliseconds clamped to 0..LATENCY_MAX_MS, or None (no bool, float or string)."""
    if type(value) is not int:
        return None
    return min(max(value, 0), LATENCY_MAX_MS)


def _call_id(key):
    """The call id cut to 40 characters, or None unless it is printable ASCII."""
    if not isinstance(key, str):
        return None
    text = key[:LATENCY_KEY_CHARS]
    return text if text and all(" " <= ch <= "~" for ch in text) else None


def latency_doc(window_id, timings):
    """The sidecar body for one window, or None when there is no valid latency to store."""
    if not isinstance(timings, dict):
        return None
    calls = timings.get("model_calls")
    tools = timings.get("tools")
    models = []
    if isinstance(calls, list):
        models = [m for m in map(_ms, calls[:LATENCY_MAX_MODEL_CALLS]) if m is not None]
    names = {}
    if isinstance(tools, dict):
        for key, value in list(tools.items())[:LATENCY_MAX_TOOL_CALLS]:
            name, ms = _call_id(key), _ms(value)
            if name is not None and ms is not None:
                names[name] = ms
    if not models and not names:
        return None
    return {
        "schema": SCHEMA,
        "window_id": window_id,
        "latency_ms": {"model_calls": models, "tools": names},
    }


def _unlink_quiet(path):
    try:
        os.unlink(path)  # a symlink is removed itself, never its target
    except FileNotFoundError:
        pass


def _latency_folder(directory):
    """The `latency` folder, made 0700. Refuses a symlink, a non-folder or another owner's folder.

    An existing folder that the current user owns is tightened to 0700 (it holds only the
    sidecars this run wrote). A folder owned by someone else is refused, not changed.
    """
    folder = Path(directory) / LATENCY_DIR
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    info = os.lstat(folder)
    if not stat.S_ISDIR(info.st_mode):  # a symlink (lstat does not follow it) or a file
        raise OSError("the latency folder is not a real folder")
    if info.st_uid != os.geteuid():
        raise OSError("the latency folder is not owned by this user")
    os.chmod(folder, 0o700)
    return folder


def write_latency(directory, window_id, timings):
    """Write `<directory>/latency/<window_id>.json` (folder 0700, file 0600).

    Returns the path, or None when there is nothing to store. Raises ValueError for a bad window
    id and OSError for an unsafe folder; a leftover tmp file is removed on any failure. A
    sidecar only: nothing reads it for the score, the report or the resume list.
    """
    if not isinstance(window_id, str) or not triage_windows.ID_RE.fullmatch(window_id):
        raise ValueError("the window id is not valid for a latency file")
    doc = latency_doc(window_id, timings)
    if doc is None:
        return None
    folder = _latency_folder(directory)
    path = folder / f"{window_id}.json"
    tmp = folder / f"{window_id}.tmp"
    text = json.dumps(doc, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    try:
        _unlink_quiet(tmp)  # a planted symlink or an old file goes; O_EXCL then makes a new one
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        fd = os.open(tmp, flags, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            os.fchmod(fd, 0o600)
            fh.write(text)
        os.replace(tmp, path)
    except BaseException:
        _unlink_quiet(tmp)
        raise
    return path


def make_record(window, outcome, cost):
    return {
        "schema": SCHEMA,
        "window_id": window["id"],
        "status": outcome["status"],
        "stop_reason": outcome["stop_reason"],
        "raw_answer": outcome["raw_answer"],
        "transcript": outcome["transcript"],
        "usage": {**outcome["usage"], "cost_usd": round(cost, 6)},
    }


def plan_text(
    todo, total, prices, cap, spent, ledger, repeat, ceiling=None, row="primary", recorded=None
):
    ceiling = live.MONTHLY_CEILING_USD if ceiling is None else ceiling
    worst = worst_case_usd(prices)
    done = total - len(todo) if recorded is None else recorded
    return "\n".join(
        [
            "triage_run: DRY RUN (no call made, no boto3, no STS)",
            *([f"  row: {row} (first pass only; not the E1 result)"] if row != "primary" else []),
            f"  windows: {total}; to run now: {len(todo)}"
            f"{' (the repeat set)' if repeat else ''}; already recorded: {done}",
            f"  per window: at most {triage_loop.MAX_CALLS} model calls, "
            f"{triage_loop.MAX_IN_TOKENS} tokens in, {triage_loop.MAX_OUT_TOKENS} out",
            f"  worst case: ${worst:.4f} each, ${worst * len(todo):.4f} for this run",
            f"  prices (UNVERIFIED): ${prices.price_in:g} in and ${prices.price_out:g} out per "
            f"million tokens, +{prices.premium:.0%} Bedrock premium",
            f"  run cap: ${cap:.2f}; monthly ceiling: ${ceiling:.2f}; "
            f"spent this month (ledger): ${spent:.4f}",
            f"  ledger: {live.tilde(ledger)}",
            f"  {live.UNVERIFIED_NOTE}",
            "  to run live: --live --max-usd N --profile-id <id> --region <region>",
        ]
    )


def parse_args(argv):
    parser = argparse.ArgumentParser(prog="python -m triage.triage_run", description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--live", action="store_true", help="really call the model")
    parser.add_argument("--max-usd", type=float, default=None, help="run cap; needed with --live")
    parser.add_argument("--init-ledger", action="store_true", help="with --live: create the ledger")
    parser.add_argument("--allow-higher-cap", action="store_true", help="allow a cap above $0.25")
    parser.add_argument("--repeat", action="store_true", help="run the 5-window repeat pass")
    parser.add_argument(
        "--limit", type=int, default=None, help="dev runs: only the first N windows"
    )
    parser.add_argument("--row", choices=ROWS, default="primary", help="the model row")
    parser.add_argument("--profile-id", default=None, help="the inference profile id")
    parser.add_argument("--region", default=None, help="the Bedrock source region")
    parser.add_argument("--role-name", default=TRIAGE_ROLE_NAME)
    # None means "not given": a sealed run takes the prices from the FROZEN.json row
    parser.add_argument("--price-in", type=float, default=None)
    parser.add_argument("--price-out", type=float, default=None)
    parser.add_argument("--premium", type=float, default=None)
    return parser.parse_args(argv)


def _freeze_module():
    try:
        from . import freeze
    except ImportError:  # rtr_tools needs transform/rtr
        raise live.LiveError(
            "the freeze module is unavailable (put transform/rtr on PYTHONPATH)"
        ) from None
    return freeze


def resolve_prices(args, run_id, cap, root=None, strict=True):
    """(Prices, cap) of the run.

    A sealed run (a run id that is not e1-dev-*) takes price_in, price_out, premium and the cap
    from the FROZEN.json row chosen by --row: the cap is the smaller of --max-usd and the row's
    max_usd, and a --price-* flag that differs from the row is refused. A dev run keeps the
    Haiku planner defaults for the primary row; the secondary row needs all three prices given
    (no Haiku defaults). `strict` False (a dry run) falls back to the flags and the defaults when
    the row cannot be read.
    """
    given = (args.price_in, args.price_out, args.premium)
    defaults = (live.DEFAULT_PRICE_IN, live.DEFAULT_PRICE_OUT, live.DEFAULT_PREMIUM)
    if is_dev(run_id):
        if args.row == "secondary" and None in given:
            raise live.LiveError(
                "--row secondary needs explicit --price-in, --price-out and --premium"
                " (the Haiku defaults are refused)"
            )
        return live.Prices(
            *(d if g is None else g for g, d in zip(given, defaults, strict=True))
        ), cap
    try:
        freeze = _freeze_module()
        root = freeze.ROOT if root is None else root
        model = freeze.row_entry(freeze.load(root), args.row)
        row = (model["price_in"], model["price_out"], model["premium"])
        if None in row or model["max_usd"] is None:
            raise freeze.FreezeError("this model row is not set")
    except (live.LiveError, ValueError):  # FreezeError is a ValueError
        if strict:
            raise
        return live.Prices(
            *(d if g is None else g for g, d in zip(given, defaults, strict=True))
        ), cap
    if any(g is not None and g != r for g, r in zip(given, row, strict=True)):
        raise live.LiveError(
            "--price-in, --price-out and --premium must equal the FROZEN.json row (or be left out)"
        )
    return live.Prices(*row), min(cap, float(model["max_usd"]))


def default_tools(run_id, env=None, athena_factory=None):
    """The five Athena tools bound to `run_id`. Fails closed before any AWS call.

    The imports are lazy: a dry run and the frozen replay need neither transform/rtr nor boto3.
    `athena_factory()` is a seam for tests; the default assumes the triage agent role.
    """
    try:
        from . import athena_reader, rtr_tools
    except ImportError:  # rtr_athena is in transform/rtr
        raise ToolsUnavailable("put transform/rtr on PYTHONPATH (it holds rtr_athena)") from None

    env = os.environ if env is None else env
    try:
        bucket = athena_reader.bucket_from_env(env)
        client = (athena_factory or athena_reader.make_athena)()
        reader = athena_reader.AthenaReader(client, bucket)
    except athena_reader.ReaderError as exc:  # fixed text: no bucket, no ARN
        raise ToolsUnavailable(str(exc)) from None
    return triage_loop.bind_tools(run_id, rtr_tools.build_tools(reader))


def default_client(profile_id, region, role_name):  # pragma: no cover - needs AWS
    return BedrockClient(make_runtime(region=region, role_name=role_name), profile_id)


def main(argv=None, *, client_factory=None, tools_factory=None, env=None, now=None, root=None):
    args = parse_args(argv)
    env = os.environ if env is None else env
    now = (lambda: datetime.now(UTC)) if now is None else now
    ledger_path, kill_file = live.default_ledger(env), live.default_kill_file(env)
    try:
        run_id = triage_windows.check_run_id(args.run_id)
        check_limit(args.limit)
        if not is_dev(run_id) and (args.repeat or args.limit is not None):
            raise live.LiveError("--repeat and --limit are for e1-dev-* run ids only")
        if args.row == "secondary" and args.repeat:
            raise live.LiveError("--repeat is refused for the secondary row (first pass only)")
        windows = triage_windows.load_windows(run_id, home=live.ai_home(env))
        cap = live.check_cap(args)
        if args.row == "secondary" and cap > _freeze_module().SECONDARY_MAX_USD:
            raise live.LiveError("--max-usd above $1.00 is refused for the secondary row")
        directory = answers_dir(run_id, env, args.row)
        if args.repeat:
            only = set(triage_windows.repeat_ids(windows))
            missing = [w for w in only if not (directory / f"{w}.json").exists()]
            if missing:
                raise live.LiveError("the repeat needs a first-pass record for every repeat window")
            directory = directory / REPEAT_DIR
        else:
            only = None
        todo = pending(windows, directory, only)
        recorded = len(only or windows) - len(todo)  # before --limit trims the list
        if args.limit is not None:
            todo = todo[: args.limit]
        month = now().strftime("%Y-%m")
        ceiling = live.ceiling_for(month)
        spent = live.month_total(ledger_path, month)
        total = len(only or windows)
        if not args.live:
            prices, cap = resolve_prices(args, run_id, cap, root, strict=False)
            shape = (todo, total, prices, cap, spent, ledger_path, args.repeat)
            print(plan_text(*shape, ceiling, args.row, recorded=recorded))
            print("  " + freeze_gate(run_id, args, root)[0])
            if not Path(ledger_path).exists():
                print("  ledger missing: a live run needs --init-ledger (nothing created now)")
            return 0
        if args.profile_id is None or args.region is None:
            raise live.LiveError("--live needs --profile-id and --region (no default)")
        status, refusal = freeze_gate(run_id, args, root)
        print(status)
        if refusal:
            raise live.LiveError(refusal)
        asked = cap
        prices, cap = resolve_prices(args, run_id, cap, root)
        if cap < asked:
            print(f"run cap clamped to the row max_usd (${cap:.2f})")
        shape = (todo, total, prices, cap, spent, ledger_path, args.repeat)
        check_profile_id(args.profile_id)
        check_region(args.region)
        if live.kill_switch_on(kill_file, env):
            raise live.LiveError("the kill switch is on (.ai-off or CERBERUS_AI_OFF): no call made")
        if spent >= ceiling:
            raise live.LiveError("the monthly ceiling is already reached: no call made")
        tools = tools_factory(run_id) if tools_factory else default_tools(run_id, env)
        if not Path(ledger_path).exists():
            if not args.init_ledger:
                raise live.LiveError("the spend ledger is missing: no call made (--init-ledger)")
            live.init_ledger(ledger_path)
        stack = contextlib.ExitStack()
        stack.enter_context(live.ledger_lock(ledger_path))
    except (live.LiveError, triage_windows.WindowsFileError, BedrockError, ToolsUnavailable) as exc:
        print(f"triage run refused: {exc}", file=sys.stderr)
        return 2
    try:
        try:
            factory = client_factory or default_client
            client = factory(args.profile_id, args.region, args.role_name)
        except BedrockError as exc:
            print(f"triage run refused: {exc}", file=sys.stderr)
            return 2
        print(plan_text(*shape, ceiling, args.row, recorded=recorded))
        return _live_run(todo, client, tools, prices, cap, ledger_path, kill_file, directory,
                         env, now, run_id, row=args.row,
                         is_repeat=args.repeat)  # fmt: skip
    finally:
        stack.close()


def _live_run(
    todo, client, tools, prices, cap, ledger_path, kill_file, directory, env, now, run_id,
    row="primary", is_repeat=False,
):  # fmt: skip
    """Run the windows in `todo`. Each ledger row carries `row` (primary or secondary) and `pass`
    (first or repeat), so triage_report can check that a sealed first pass books each window
    once. Extra keys are additive: live.month_total reads only cost_usd, date and kind."""
    worst = round(worst_case_usd(prices), 6)
    run_cost, stop, done = 0.0, None, 0
    try:
        for window in todo:
            if live.kill_switch_on(kill_file, env):
                stop = "kill_switch"
            elif run_cost + worst > cap:
                stop = "run_cap"
            elif live.month_total(ledger_path, now().strftime("%Y-%m")) + worst > (
                live.ceiling_for(now().strftime("%Y-%m"))
            ):
                stop = "monthly_ceiling"
            if stop:
                break
            key = {"date": now().strftime("%Y-%m-%d"), "sweep_id": run_id, "case_id": window["id"],
                   "row": row, "pass": "repeat" if is_repeat else "first"}  # fmt: skip
            live.append_ledger(ledger_path, {**key, "kind": "reserve", "cost_usd": worst})
            cost, halt = worst, None
            try:
                outcome = triage_loop.investigate(client, window, tools)
                cost = prices.cost(
                    outcome["usage"]["input_tokens"], outcome["usage"]["output_tokens"]
                )
                write_record(directory, make_record(window, outcome, cost))
                try:
                    write_latency(directory, window["id"], outcome.get("latency_ms"))
                except Exception:  # the record is saved; a missing sidecar never costs a window
                    print(f"  latency not written for {window['id']}", file=sys.stderr)
                done += 1
            except BedrockError as exc:
                halt = "client_error"  # usage unknown: the worst case stays booked
                print(f"  stopped on {window['id']}: {exc}", file=sys.stderr)  # fixed text only
            except KeyboardInterrupt:
                halt = "interrupted"
            except Exception:  # no echo; the worst case stays booked
                halt = "internal_error"
            if halt in ("client_error", "internal_error"):
                # The model may have seen part of the window: save it as stopped so a resume
                # never runs it again (a miss, ADR 0032 Decision 9).
                stub = {"status": "stopped", "stop_reason": "client_error", "raw_answer": None,
                        "transcript": [], "usage": {"calls": 0, "input_tokens": 0,
                                                    "output_tokens": 0}}  # fmt: skip
                write_record(directory, make_record(window, stub, cost))
            run_cost += cost
            live.append_ledger(
                ledger_path,
                {
                    **key,
                    "kind": "settle",
                    "cost_usd": round(round(cost, 6) - worst, 6),
                    "booked": "usage" if halt is None else "worst_case_estimate",
                },  # fmt: skip
            )
            if halt:
                stop = halt
                break
    except KeyboardInterrupt:
        stop = "interrupted"
    except (live.LiveError, OSError):
        stop = "ledger_error"
    print(
        f"triage run {run_id}: {done} of {len(todo)} investigations recorded, "
        f"cost ${run_cost:.4f}, {'STOPPED (' + stop + ')' if stop else 'complete'}"
    )
    return 1 if stop else 0


if __name__ == "__main__":
    sys.exit(main())
