"""`make triage FINDING=<id>`: the local, fail-open triage command (ADR 0032 D8, ADR 0025 d5).

FAIL-OPEN: this command never blocks anything and never raises. Any problem (a bad id, no
tools, no model, no AWS) prints one line and exits 0. The eval harness is the opposite: it
fails closed. This command only helps an operator read a finding.

PR A (offline core) has no Athena tools yet: it checks the finding id and says the live
investigation is not available. PR B wires the tools and the capped model call (the same loop,
the same budget, the same ledger as `triage_run`). Nothing here reads AWS or calls a model.
"""

import re
import sys

FINDING_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}")


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    try:
        finding = args[0] if args else ""
        if not FINDING_RE.fullmatch(finding):
            print("triage: give a finding id (make triage FINDING=<id>). Nothing was run.")
            return 0
        print(
            f"triage: finding {finding}: the live investigation is not available yet "
            "(the Athena tools arrive in plan 18.8 PR B). Nothing was run."
        )
    except Exception:  # fail-open: never block the operator
        print("triage: not available. Nothing was run.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
