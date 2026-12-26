"""`python -m eval_inv`: run the committed scripts on the FakeAdapter (ADR 0039 D7). $0, no model.

Run it from `console/` with PYTHONPATH=../agents (`make eval-inv` sets both). It prints the case
ids, the pass or fail, the reason codes, and counts. It prints no prompt, tool output or answer.
Exit 0 when every case passes, 1 when a case fails, 2 when the pass rules or a script file is
refused (fail closed).

`python -m eval_inv --model <key> --live` is the owner's live run (ADR 0039 D7, D8). It refuses
with exit 2 unless CERBERUS_MONEY_OK holds a date inside a recorded dated OK, the AI home is
`~/.cerberus`, and the committed prices and profile id and the owner entry are set. No row is
needed for this run. It holds `inv-eval.lock`, and after the run it writes one run record,
`observability/runs/inv-eval-<date>.json`, and prints its sha256. The owner commits the proposed
row by PR. No dated OK is recorded yet, so it always refuses today.
"""

import os
import secrets
import sys
from datetime import UTC, datetime
from pathlib import Path

from cerberus_core.errors import CallRefused, GateRefused
from cerberus_core.killswitch import default_home
from cerberus_core.ledger import EVAL_CAPS

from cerberus_investigator import bedrock_adapter, live_guard, model_catalog

from . import record, runner

MONEY_ENV = "CERBERUS_MONEY_OK"
# The dated money OKs are model_catalog.MONEY_OK_WINDOWS (ADR 0039 D8 gate 3). None is recorded
# yet, so the live run refuses until the owner adds one.
# The runtime of `--live` is the real package, built by _real_runtime_for() when this is None.
# A test sets it to a stub. The package is imported only there (plan milestone 2, item 6).
RUNTIME_FOR = None
INVESTIGATOR = Path(__file__).resolve().parents[1] / "cerberus_investigator"


def _real_runtime_for():
    """The runtime_for of the real package, with the owner's login as the role source.

    The import is here, so a run without boto3 refuses with one fixed line (see _live).
    """
    from cerberus_bedrock_runtime import runtime as bedrock_runtime

    return bedrock_runtime.runtime_for(role_session=bedrock_runtime.owner_role_session())


def money_ok(value, today) -> bool:
    """True when `value` is today's UTC date and a recorded dated OK covers today. Else False."""
    return value == today and model_catalog.money_ok_today(model_catalog.MONEY_OK_WINDOWS, today)


def new_run_id() -> str:
    """A run id: the UTC date and 8 random hex digits, fresh for each run."""
    return f"{datetime.now(UTC).strftime('%Y%m%d')}-{secrets.token_hex(4)}"


def session_key(run_id: str, case_id: str) -> str:
    """The session id of one case of one run. The cap is per session, so each run has its own."""
    return f"{run_id}-{case_id}"


def _report(summary) -> int:
    for r in summary.results:
        verdict = "pass" if r.passed else "FAIL"
        codes = f" {','.join(r.reasons)}" if r.reasons else ""
        print(f"{r.case_id} {verdict} {r.rule} {r.outcome}{codes}")
    caps = ", ".join(f"{k}={v}" for k, v in sorted(summary.caps_hit().items())) or "none"
    print(f"eval-inv: prompt {summary.prompt_sha256[:19]} rules {summary.rules_sha256[:12]}")
    print(f"eval-inv: {summary.passed} of {summary.total} cases passed; caps hit: {caps}")
    return 0 if summary.passed == summary.total else 1


def _fake() -> int:
    try:
        summary = runner.run_corpus(runner.fake_adapter)
    except (runner.RulesRefused, runner.CorpusError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    return _report(summary)


def _live(model: str, env, records_dir) -> int:
    """The money OK, the gates, the eval lock, the run, then the run record. One fixed line on
    each refusal."""
    today = model_catalog.utc_today()
    if not money_ok(env.get(MONEY_ENV), today):
        print("eval-inv: refused: the live run needs the owner's dated money OK", file=sys.stderr)
        return 2
    try:
        runner.load_rules()  # refuses a changed rules file before any call
        corpus_sha = model_catalog.corpus_sha256()
    except (runner.RulesRefused, runner.CorpusError, OSError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    ai_home = Path(default_home(env))
    try:
        runtime_for = RUNTIME_FOR if RUNTIME_FOR is not None else _real_runtime_for()
    except ImportError:
        print(
            "eval-inv: refused: the live run needs boto3 (see console/README.md)",
            file=sys.stderr,
        )
        return 2
    except Exception:  # any other error while the runtime is made: a fixed line, no traceback
        print("eval-inv: refused: the live runtime could not be made", file=sys.stderr)
        return 2
    routes = bedrock_adapter.eval_routes(
        runtime_for,
        ai_home=ai_home,
        committed_path=INVESTIGATOR / model_catalog.COMMITTED_FILE,
        rows_path=INVESTIGATOR / model_catalog.ROWS_FILE,
        caps=EVAL_CAPS,  # the eval window caps (owner decision 2026-12-26); no other caller
    )
    factory = routes.get(model)
    if factory is None:
        print("eval-inv: refused: the model is not offered for an eval run", file=sys.stderr)
        return 2
    if record.record_exists(records_dir, today):
        print("eval-inv: refused: a run record for today already exists", file=sys.stderr)
        return 2
    run_id = new_run_id()
    try:
        with live_guard.eval_lock(ai_home):
            # Checked again under the lock: a record written by another run after the first check
            # must stop this run before its first model call.
            if record.record_exists(records_dir, today):
                print("eval-inv: refused: a run record for today already exists", file=sys.stderr)
                return 2
            before = record.ledger_total_micro(ai_home)
            summary = runner.run_corpus(
                lambda case: factory.for_session(session_key(run_id, case.id))
            )
            ledger_micro = record.ledger_total_micro(ai_home) - before
            body = record.build_record(
                run_id=run_id,
                day=today,
                route=factory.route,
                summary=summary,
                ledger_micro=ledger_micro,
                corpus_sha=corpus_sha,
            )
            path, digest = record.write_run_record(records_dir, body)
    except live_guard.LiveRefused as exc:
        print(f"eval-inv: refused: {exc.reason}", file=sys.stderr)
        return 2
    except (runner.RulesRefused, runner.CorpusError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    except (GateRefused, CallRefused):
        print("eval-inv: refused: the call was not allowed", file=sys.stderr)
        return 2
    except (OSError, ValueError):
        print("eval-inv: refused: the run could not be recorded", file=sys.stderr)
        return 2
    code = _report(summary)
    print(f"eval-inv: run record {path.name} sha256 {digest}")
    return code


def main(argv=(), env=None, records_dir=None) -> int:
    args = list(argv)
    env = os.environ if env is None else env
    if not args:
        return _fake()
    if len(args) == 3 and args[0] == "--model" and args[2] == "--live" and args[1]:
        return _live(args[1], env, model_catalog.RUNS_DIR if records_dir is None else records_dir)
    print("eval-inv: refused: use no arguments, or --model <key> --live", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
