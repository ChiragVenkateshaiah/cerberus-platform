"""`make triage-tools-check`: the OWNER-RUN, READ-ONLY smoke test of the 5 triage tools (18.8 PR B).

It runs each tool once on one real run id and time range, through the real reader (the role
cerberus-kelvora-triage-agent, Athena workgroup cerberus_kelvora, results under
s3://<results bucket>/agent/), and prints only shapes and sizes: the tool name, the top-level
keys, the number of rows and the size of the result in characters. It prints no value, no SQL,
no bucket and no ARN. It proves what the offline tests cannot: that the SQL runs on Athena and
returns the columns the tools expect (the Athena items marked (U) in the plan).

    KELVORA_ATHENA_RESULTS_BUCKET=<bucket> make triage-tools-check RUN_ID=<id> FROM=<t> TO=<t>

Exit code: 0 when all five tools answer, 3 when a tool fails, 2 on a bad argument or setup.
It is NOT part of `make verify` or any workflow: it needs AWS.
"""

import argparse
import json
import os
import sys

from . import athena_reader, rtr_tools, tool_sql, triage_loop


def _bucket_for(lo, hi):
    """The smallest bucket size (minutes) that keeps the range within 48 buckets."""
    for size in tool_sql.BUCKETS:
        if tool_sql.buckets_touched(lo, hi, size) <= tool_sql.MAX_BUCKETS:
            return size
    raise triage_loop.ToolError("bad tool arguments")


def calls(lo_text, hi_text):
    """(tool, args) for the five tools on one range. Raises ToolError for a bad range."""
    lo, hi = rtr_tools.parse_time(lo_text), rtr_tools.parse_time(hi_text)
    tool_sql.check_window(lo, hi)
    bucket = _bucket_for(lo, hi)
    span = {"from": lo_text, "to": hi_text}
    return [
        ("window_overview", span),
        ("issuer_compare", {"metric": "reject", **span}),
        ("series", {"issuer": "p01", "metric": "reject", "bucket_min": bucket, **span}),
        ("creditor_spread", {"issuer": "p01", **span}),
        ("volume_profile", {"issuer": "p01", "bucket_min": bucket, **span}),
    ]


def shape_line(name, result):
    text = json.dumps(result, sort_keys=True, separators=(",", ":"), allow_nan=False)
    rows = result.get("rows")
    count = len(rows) if isinstance(rows, list) else "-"
    return f"{name}: ok keys={','.join(sorted(result))} rows={count} chars={len(text)}"


def main(argv=None, *, env=None, athena_factory=None):
    parser = argparse.ArgumentParser(prog="python -m triage.tools_check", description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--from", dest="lo", required=True)
    parser.add_argument("--to", dest="hi", required=True)
    args = parser.parse_args(argv)
    env = os.environ if env is None else env
    try:
        plan = calls(args.lo, args.hi)
        bucket = athena_reader.bucket_from_env(env)
        client = (athena_factory or athena_reader.make_athena)()
        tools = triage_loop.bind_tools(
            args.run_id, rtr_tools.build_tools(athena_reader.AthenaReader(client, bucket))
        )
    except (triage_loop.ToolError, athena_reader.ReaderError) as exc:
        print(f"triage-tools-check: refused: {exc}", file=sys.stderr)
        return 2
    failed = 0
    for name, tool_args in plan:
        try:
            print(shape_line(name, triage_loop.fit(tools.call(name, tool_args))))
        except (triage_loop.ToolError, athena_reader.ReaderError) as exc:  # fixed texts
            print(f"{name}: FAIL {exc}")
            failed += 1
        except Exception as exc:  # no message: it may hold SQL or an ARN
            print(f"{name}: FAIL {type(exc).__name__}")
            failed += 1
    print(f"triage-tools-check: {len(plan) - failed} of {len(plan)} tools answered")
    return 3 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
