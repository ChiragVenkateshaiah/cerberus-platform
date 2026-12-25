"""`python -m eval_inv`: run the committed scripts on the FakeAdapter (ADR 0039 D7). $0, no model.

Run it from `console/` with PYTHONPATH=../agents (`make eval-inv` sets both). It prints the case
ids, the pass or fail, the reason codes, and counts. It prints no prompt, tool output or answer.
Exit 0 when every case passes, 1 when a case fails, 2 when the pass rules or a script file is
refused (fail closed).

`python -m eval_inv --model <key> --live` is the owner's live run (ADR 0039 D7, D8). It refuses
with exit 2 unless the model is offered (every gate passes) and CERBERUS_MONEY_OK holds a date
inside a recorded dated OK. No dated OK is recorded yet, so it always refuses today.
"""

import os
import secrets
import sys
from datetime import UTC, datetime
from pathlib import Path

from cerberus_core.killswitch import default_home

from cerberus_investigator import bedrock_adapter, model_catalog
from cerberus_investigator.prompt import PROMPT_SHA256

from . import runner

MONEY_ENV = "CERBERUS_MONEY_OK"
# The dated money OKs are model_catalog.MONEY_OK_WINDOWS (ADR 0039 D8 gate 3). None is recorded
# yet, so the live run refuses until the owner adds one.
# No runtime is built in this step: the AWS SDK stays out of the investigator package. With no
# runtime no model is offered, so the live run refuses (the next PR adds the runtime).
RUNTIME_FOR = None
INVESTIGATOR = Path(__file__).resolve().parents[1] / "cerberus_investigator"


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


def _live(model: str, env) -> int:
    """The gates, then the money OK, then the run. Each refusal prints one fixed line."""
    if not money_ok(env.get(MONEY_ENV), model_catalog.utc_today()):
        print("eval-inv: refused: the live run needs the owner's dated money OK", file=sys.stderr)
        return 2
    try:
        rules_sha = runner.load_rules()[1]
    except (runner.RulesRefused, runner.CorpusError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    offered = bedrock_adapter.offered_factories(
        RUNTIME_FOR,
        ai_home=Path(default_home(env)),
        committed_path=INVESTIGATOR / model_catalog.COMMITTED_FILE,
        rows_path=INVESTIGATOR / model_catalog.ROWS_FILE,
        prompt_sha=PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    factory = offered.get(model)
    if factory is None:
        print("eval-inv: refused: the model is not offered", file=sys.stderr)
        return 2
    run_id = new_run_id()
    try:
        summary = runner.run_corpus(lambda case: factory.for_session(session_key(run_id, case.id)))
    except (runner.RulesRefused, runner.CorpusError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    return _report(summary)


def main(argv=(), env=None) -> int:
    args = list(argv)
    env = os.environ if env is None else env
    if not args:
        return _fake()
    if len(args) == 3 and args[0] == "--model" and args[2] == "--live" and args[1]:
        return _live(args[1], env)
    print("eval-inv: refused: use no arguments, or --model <key> --live", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
