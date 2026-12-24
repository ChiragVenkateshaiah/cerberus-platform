"""`python -m eval_inv`: run the committed scripts on the FakeAdapter (ADR 0039 D7). $0, no model.

Run it from `console/` with PYTHONPATH=../agents (`make eval-inv` sets both). It prints the case
ids, the pass or fail, the reason codes, and counts. It prints no prompt, tool output or answer.
Exit 0 when every case passes, 1 when a case fails, 2 when the pass rules or a script file is
refused (fail closed).
"""

import sys

from . import runner


def main() -> int:
    try:
        summary = runner.run_corpus(runner.fake_adapter)
    except (runner.RulesRefused, runner.CorpusError) as exc:
        print(f"eval-inv: refused: {exc}", file=sys.stderr)
        return 2
    for r in summary.results:
        verdict = "pass" if r.passed else "FAIL"
        codes = f" {','.join(r.reasons)}" if r.reasons else ""
        print(f"{r.case_id} {verdict} {r.rule} {r.outcome}{codes}")
    caps = ", ".join(f"{k}={v}" for k, v in sorted(summary.caps_hit().items())) or "none"
    print(f"eval-inv: prompt {summary.prompt_sha256[:19]} rules {summary.rules_sha256[:12]}")
    print(f"eval-inv: {summary.passed} of {summary.total} cases passed; caps hit: {caps}")
    return 0 if summary.passed == summary.total else 1


if __name__ == "__main__":
    raise SystemExit(main())
