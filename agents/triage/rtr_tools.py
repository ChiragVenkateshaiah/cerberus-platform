"""The five aggregate-only triage tools (plan 18.8 PR B, ADR 0032 Decision 8).

`build_tools(reader)` returns the `impls` dict that `triage_loop.bind_tools` takes: one entry per
tool, `{"spec": a Converse toolSpec, "run": f(run_id, args) -> dict}`. Rules:
- the run id comes from the closure of `bind_tools` and is checked here again; the tool schema
  never offers it, and a "run_id" key in the arguments is refused;
- the arguments are checked one by one (a whitelist, a regex plus a real date, or an int in a
  list); any other value raises ToolError("bad tool arguments") and no query is issued;
- one Athena query per call, built by tool_sql.py from whitelisted values only;
- the result is rebuilt from scratch with a fixed allowlist of keys: whole numbers as int, rates
  rounded to 3 decimals (null, NaN, inf and values outside 0 to 1 are refused), times as
  minute text with Z, and the only strings are issuer names, metric names and times. A row whose
  issuer is not p01 to p08 is dropped. Nothing else of the data reaches the model.
Pure standard library plus rtr_athena (through tool_sql). No boto3.
"""

import math
import re
from datetime import datetime

import rtr_athena

from . import tool_sql
from .tool_sql import BUCKETS, DATA_END, DATA_FIRST, DATA_LAST, ISSUERS, METRICS
from .triage_loop import ToolError

__all__ = ["ALLOWED_KEYS", "BUCKETS", "DATA_FIRST", "DATA_LAST", "ISSUERS", "METRICS",
           "build_tools"]  # fmt: skip

BAD_ARGS = tool_sql.BAD_ARGS
BAD_RESULT = "tool result invalid"
TIME_RE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z", re.ASCII)
INT_RE = re.compile(r"\d{1,9}", re.ASCII)
MAX_ISSUER_ROWS = len(ISSUERS)

ALLOWED_KEYS = {
    "window_overview": {
        "top": {"rows", "network"},
        "rows": {"issuer", "n", "reject_rate", "pending_rate", "slow_rate", "pattern_share"},
        "network": {"n", "reject_rate", "pending_rate", "slow_rate", "pattern_share"},
    },
    "issuer_compare": {
        "top": {"metric", "rows", "network_window_rate", "network_base_rate"},
        "rows": {"issuer", "window_rate", "base_rate", "n"},
    },
    "series": {
        "top": {"issuer", "metric", "bucket_min", "rows"},
        "rows": {"t", "n", "rate"},
    },
    "creditor_spread": {
        "top": {
            "issuer",
            "n",
            "distinct_creditors",
            "top1_share",
            "top10_share",
            "base_distinct_per_payment",
            "window_distinct_per_payment",
        },  # fmt: skip
    },
    "volume_profile": {
        "top": {"issuer", "rows"},
        "rows": {"t", "n", "net_n"},
    },
}


# ---- the arguments --------------------------------------------------------------------------
def parse_time(value):
    """A UTC minute `YYYY-MM-DDTHH:MMZ` as a datetime, else ToolError."""
    if not isinstance(value, str) or not TIME_RE.fullmatch(value):
        raise ToolError(BAD_ARGS)
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%MZ")
    except ValueError:
        raise ToolError(BAD_ARGS) from None


def _enum(value, allowed):
    if not isinstance(value, str) or value not in allowed:
        raise ToolError(BAD_ARGS)
    return value


def _bucket(value):
    if type(value) is not int or value not in BUCKETS:
        raise ToolError(BAD_ARGS)
    return value


def _prepare(run_id, args, props, required):
    if not isinstance(run_id, str) or not rtr_athena.RUN_ID_RE.fullmatch(run_id):
        raise ToolError(BAD_ARGS)
    if not isinstance(args, dict) or set(args) - set(props) or set(required) - set(args):
        raise ToolError(BAD_ARGS)
    return args


def _window(args):
    return tool_sql.check_window(parse_time(args["from"]), parse_time(args["to"]))


# ---- the results ----------------------------------------------------------------------------
def _int(value):
    if not isinstance(value, str) or not INT_RE.fullmatch(value):
        raise ToolError(BAD_RESULT)
    return int(value)


def _rate(value):
    """A rate rounded to 3 decimals, or None for a null (an empty set). NaN and inf are refused."""
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ToolError(BAD_RESULT) from None
    if not math.isfinite(number) or not 0.0 <= number <= 1.0:
        raise ToolError(BAD_RESULT)
    return round(number, 3)


def _minute(value):
    """A bucket start as minute text with Z, inside the data dates, else ToolError."""
    if not isinstance(value, str) or not TIME_RE.fullmatch(value):
        raise ToolError(BAD_RESULT)
    try:
        moment = datetime.strptime(value, "%Y-%m-%dT%H:%MZ")
    except ValueError:
        raise ToolError(BAD_RESULT) from None
    if not tool_sql.DATA_START <= moment < DATA_END:
        raise ToolError(BAD_RESULT)
    return moment.strftime("%Y-%m-%dT%H:%MZ")


def _split_issuers(rows):
    """(issuer rows, the network row or None). A row that is not p01 to p08 is dropped."""
    issuers, network = [], None
    for row in rows:
        if row.get("is_net") == "1":
            network = row
        elif row.get("issuer") in ISSUERS:
            issuers.append(row)
    issuers = sorted(issuers, key=lambda r: r["issuer"])
    if len({r["issuer"] for r in issuers}) != len(issuers):
        raise ToolError(BAD_RESULT)
    return issuers[:MAX_ISSUER_ROWS], network


def _enforce(tool, result):
    """Last check: only the allowlisted keys, at the top level and in the rows."""
    allowed = ALLOWED_KEYS[tool]
    if set(result) - allowed["top"]:
        raise ToolError(BAD_RESULT)
    for key in ("rows",):
        for row in result.get(key, []):
            if set(row) - allowed[key]:
                raise ToolError(BAD_RESULT)
    if "network" in result and set(result["network"]) - allowed["network"]:
        raise ToolError(BAD_RESULT)
    return result


# ---- the tools ------------------------------------------------------------------------------
def _window_overview(reader, run_id, args):
    _prepare(run_id, args, ("from", "to"), ("from", "to"))
    lo, hi = _window(args)
    rows = reader.query("window_overview", tool_sql.window_overview(run_id, lo, hi))
    issuers, network = _split_issuers(rows)
    keys = ("reject_rate", "pending_rate", "slow_rate", "pattern_share")

    def shape(row):
        return {"n": _int(row.get("n")), **{k: _rate(row.get(k)) for k in keys}}

    out_rows = [{"issuer": r["issuer"], **shape(r)} for r in issuers]
    empty = {"n": 0, **{k: None for k in keys}}
    return _enforce(
        "window_overview", {"rows": out_rows, "network": shape(network) if network else empty}
    )


def _issuer_compare(reader, run_id, args):
    _prepare(run_id, args, ("metric", "from", "to"), ("metric", "from", "to"))
    metric = _enum(args["metric"], METRICS)
    lo, hi = _window(args)
    rows = reader.query("issuer_compare", tool_sql.issuer_compare(run_id, metric, lo, hi))
    issuers, network = _split_issuers(rows)
    out_rows = [
        {
            "issuer": r["issuer"],
            "window_rate": _rate(r.get("window_rate")),
            "base_rate": _rate(r.get("base_rate")),
            "n": _int(r.get("n")),
        }
        for r in issuers
    ]
    net = network or {}
    return _enforce(
        "issuer_compare",
        {
            "metric": metric,
            "rows": out_rows,
            "network_window_rate": _rate(net.get("window_rate")),
            "network_base_rate": _rate(net.get("base_rate")),
        },
    )


def _series(reader, run_id, args):
    _prepare(run_id, args, ("bucket_min", "from", "issuer", "metric", "to"),
             ("bucket_min", "from", "issuer", "metric", "to"))  # fmt: skip
    issuer, metric = _enum(args["issuer"], ISSUERS), _enum(args["metric"], METRICS)
    bucket = _bucket(args["bucket_min"])
    lo, hi = _window(args)
    rows = reader.query("series", tool_sql.series(run_id, issuer, metric, lo, hi, bucket))
    out_rows = [
        {"t": _minute(r.get("t")), "n": _int(r.get("n")), "rate": _rate(r.get("rate"))}
        for r in rows[: tool_sql.MAX_BUCKETS]
    ]
    return _enforce(
        "series", {"issuer": issuer, "metric": metric, "bucket_min": bucket, "rows": out_rows}
    )


def _creditor_spread(reader, run_id, args):
    _prepare(run_id, args, ("from", "issuer", "to"), ("from", "issuer", "to"))
    issuer = _enum(args["issuer"], ISSUERS)
    lo, hi = _window(args)
    rows = reader.query("creditor_spread", tool_sql.creditor_spread(run_id, issuer, lo, hi))
    if len(rows) != 1:
        raise ToolError(BAD_RESULT)
    row = rows[0]
    return _enforce(
        "creditor_spread",
        {
            "issuer": issuer,
            "n": _int(row.get("n")),
            "distinct_creditors": _int(row.get("distinct_creditors")),
            "top1_share": _rate(row.get("top1_share")),
            "top10_share": _rate(row.get("top10_share")),
            "base_distinct_per_payment": _rate(row.get("base_distinct_per_payment")),
            "window_distinct_per_payment": _rate(row.get("window_distinct_per_payment")),
        },
    )


def _volume_profile(reader, run_id, args):
    _prepare(run_id, args, ("bucket_min", "from", "issuer", "to"),
             ("bucket_min", "from", "issuer", "to"))  # fmt: skip
    issuer = _enum(args["issuer"], ISSUERS)
    bucket = _bucket(args["bucket_min"])
    lo, hi = _window(args)
    rows = reader.query("volume_profile", tool_sql.volume_profile(run_id, issuer, lo, hi, bucket))
    out_rows = [
        {"t": _minute(r.get("t")), "n": _int(r.get("n")), "net_n": _int(r.get("net_n"))}
        for r in rows[: tool_sql.MAX_BUCKETS]
    ]
    return _enforce("volume_profile", {"issuer": issuer, "rows": out_rows})


# ---- the specs ------------------------------------------------------------------------------
_FROM = {"type": "string", "description": "UTC minute YYYY-MM-DDTHH:MMZ, included"}
_TO = {
    "type": "string",
    "description": "UTC minute YYYY-MM-DDTHH:MMZ, excluded; at most 12 hours after from",
}
_ISSUER = {"type": "string", "enum": list(ISSUERS)}
_METRIC = {"type": "string", "enum": list(METRICS)}
_BUCKET = {"type": "integer", "enum": list(BUCKETS), "description": "bucket size in minutes"}


def _spec(name, description, props):
    schema = {
        "type": "object",
        "properties": dict(sorted(props.items())),
        "required": sorted(props),
    }
    return {"name": name, "description": description, "inputSchema": {"json": schema}}


SPECS = {
    "window_overview": _spec(
        "window_overview",
        "Aggregate only. For each issuer p01 to p08 and for the whole network: the payment "
        "count n and the rates reject_rate, pending_rate, slow_rate and pattern_share (0 to 1) "
        "over the time range.",
        {"from": _FROM, "to": _TO},
    ),
    "issuer_compare": _spec(
        "issuer_compare",
        "Aggregate only. For one metric (reject, pending, slow or pattern): the rate of each "
        "issuer in the time range, its rate in the 7 days before the range, and the same two "
        "rates for the whole network.",
        {"metric": _METRIC, "from": _FROM, "to": _TO},
    ),
    "series": _spec(
        "series",
        "Aggregate only. One issuer and one metric as time buckets: bucket start t, payment "
        "count n and rate. Buckets are aligned to the bucket size (a range that touches more than "
        "48 buckets is refused: raise bucket_min or shorten the range). Empty buckets are "
        "left out.",
        {"issuer": _ISSUER, "metric": _METRIC, "from": _FROM, "to": _TO, "bucket_min": _BUCKET},
    ),
    "creditor_spread": _spec(
        "creditor_spread",
        "Aggregate only. For one issuer in the time range: payment count n, distinct creditors, "
        "the share of payments that go to the top 1 and the top 10 creditors, and distinct "
        "creditors per payment in the range and in the 7 days before.",
        {"issuer": _ISSUER, "from": _FROM, "to": _TO},
    ),
    "volume_profile": _spec(
        "volume_profile",
        "Aggregate only. For one issuer: the payment count n per time bucket, and the count of "
        "all issuers net_n. Buckets are aligned to the bucket size (a range that touches more "
        "than 48 buckets is refused: raise bucket_min or shorten the range). Empty buckets "
        "are left out.",
        {"issuer": _ISSUER, "from": _FROM, "to": _TO, "bucket_min": _BUCKET},
    ),
}
_RUNNERS = {
    "window_overview": _window_overview,
    "issuer_compare": _issuer_compare,
    "series": _series,
    "creditor_spread": _creditor_spread,
    "volume_profile": _volume_profile,
}


def build_tools(reader):
    """The impls dict for `triage_loop.bind_tools`. `reader.query(name, sql) -> list[dict]`."""

    def make(runner):
        return lambda run_id, args: runner(reader, run_id, args)

    return {name: {"spec": SPECS[name], "run": make(_RUNNERS[name])} for name in sorted(_RUNNERS)}
