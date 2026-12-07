"""The SQL of the five triage tools (plan 18.8 PR B, ADR 0032 Decision 8).

Each builder returns ONE read-only SELECT on `kelvora.fct_rtr_payments` (the gold payments
table), starting with the marker line `-- tool:<name>`, with a hard LIMIT. No text of the model
reaches the SQL: the run id passes `rtr_athena.run_id_list`; the issuer, the metric and the
bucket come from the whitelists below (the SQL holds the whitelist's own value); the times are
`datetime` objects that the builder formats itself. The final select list never holds a
remittance text, a uetr, an end-to-end id, an account, a message id, an amount or a creditor
agent: it holds counts and rates, a bucket start and the debtor agent (the issuer name).

Metric definitions mirror transform/rtr/baselines.py (the time is `submitted_at`):
reject = status RJCT; pending = status PDNG; slow = status_latency_ms > 20000; pattern =
amount in (999.00, 4999.00, 9999.00). Gold is a left join, so it keeps a pacs.008 that has no
pacs.002 yet (null status); baselines.ingest counts a payment only once it has a pacs.002. Every
tool therefore reads only rows with `status is not null`: n, every rate and every base window
are over answered payments, the same population as the baselines (a test compares them). A rate
is count_if(metric) / count(*) as a double, null when the count is 0. The whitelisted literals
are inlined: Athena ExecutionParameters are
unproven (U).

Pure standard library plus rtr_athena (the shared run id check). No boto3.
"""

from datetime import datetime, timedelta

import rtr_athena

from .triage_loop import ToolError

TABLE = "kelvora.fct_rtr_payments"
ISSUERS = tuple(f"p{n:02d}" for n in range(1, 9))
METRICS = ("reject", "pending", "slow", "pattern")
BUCKETS = (5, 10, 15, 30, 60)
DATA_FIRST = "2026-11-22"  # equals rtr_data_quality.WINDOW_FIRST (a test checks it)
DATA_LAST = "2026-12-06"  # equals rtr_data_quality.WINDOW_LAST
DATA_START = datetime(2026, 11, 22)  # the first minute of DATA_FIRST
DATA_END = datetime(2026, 12, 7)  # the end of DATA_LAST
MAX_SPAN = timedelta(hours=12)
BASE_SPAN = timedelta(days=7)
MAX_BUCKETS = 48
SLOW_MS = 20_000  # baselines.SLOW_MS
PATTERN_AMOUNTS = ("999.00", "4999.00", "9999.00")  # generate_rtr.PATTERN_AMOUNTS
ISSUER_LIMIT = 20  # 8 issuers, the network row and a margin for a name that is not whitelisted
BAD_ARGS = "bad tool arguments"
TOO_MANY_BUCKETS = "too many buckets: raise bucket_min or shorten the range"

PREDICATES = {
    "reject": "status = 'RJCT'",
    "pending": "status = 'PDNG'",
    "slow": f"status_latency_ms > {SLOW_MS}",
    "pattern": f"amount in ({', '.join(PATTERN_AMOUNTS)})",
}
RATE_NAMES = {
    "reject": "reject_rate",
    "pending": "pending_rate",
    "slow": "slow_rate",
    "pattern": "pattern_share",
}
BUCKET_FORMAT = "'%Y-%m-%dT%H:%iZ'"
_EPOCH = datetime(1970, 1, 1)
_ISSUER = {name: name for name in ISSUERS}
_METRIC = {name: name for name in METRICS}
_BUCKET = {size: size for size in BUCKETS}


def check_window(lo, hi):
    """(lo, hi) when the range is valid: lo < hi, at most 12 hours, inside the data dates."""
    if not (isinstance(lo, datetime) and isinstance(hi, datetime)):
        raise ToolError(BAD_ARGS)
    if lo.tzinfo is not None or hi.tzinfo is not None or lo.second or hi.second:
        raise ToolError(BAD_ARGS)
    if not lo < hi or hi - lo > MAX_SPAN or lo < DATA_START or hi > DATA_END:
        raise ToolError(BAD_ARGS)
    return lo, hi


def buckets_touched(lo, hi, bucket):
    """The number of `bucket`-minute buckets (aligned to the epoch) that [lo, hi) touches."""
    first = int((lo - _EPOCH).total_seconds() // 60) // bucket
    last = (int((hi - _EPOCH).total_seconds() // 60) - 1) // bucket
    return last - first + 1


def _lit(moment):
    return "timestamp '" + moment.strftime("%Y-%m-%d %H:%M:00") + "'"


def _where(run_id, lo, hi, extra=""):
    return (
        f"from {TABLE} where run_id in ({rtr_athena.run_id_list([run_id])}) "
        f"and status is not null{extra} "
        f"and submitted_at >= {_lit(lo)} and submitted_at < {_lit(hi)}"
    )


def _rate(predicate, cond=None):
    when = predicate if cond is None else f"{cond} and ({predicate})"
    den = "count(*)" if cond is None else f"count_if({cond})"
    return f"cast(count_if({when}) as double) / nullif({den}, 0)"


def _pick(table, key):
    try:
        return table[key]
    except (KeyError, TypeError):
        raise ToolError(BAD_ARGS) from None


def _bucket_sql(size):
    sec = _pick(_BUCKET, size) * 60
    return (
        f"date_format(from_unixtime(floor(to_unixtime(submitted_at) / {sec}) * {sec}), "
        f"{BUCKET_FORMAT})"
    )


def _check_buckets(lo, hi, bucket):
    if buckets_touched(lo, hi, _pick(_BUCKET, bucket)) > MAX_BUCKETS:
        raise ToolError(TOO_MANY_BUCKETS)


def window_overview(run_id, lo, hi):
    lo, hi = check_window(lo, hi)
    rates = ",\n  ".join(f"{_rate(PREDICATES[m])} as {RATE_NAMES[m]}" for m in METRICS)
    return (
        "-- tool:window_overview\n"
        "select debtor_agent as issuer, grouping(debtor_agent) as is_net, count(*) as n,\n"
        f"  {rates}\n"
        f"{_where(run_id, lo, hi)}\n"
        "group by grouping sets ((debtor_agent), ())\n"
        f"order by grouping(debtor_agent) desc, debtor_agent limit {ISSUER_LIMIT}"
    )


def issuer_compare(run_id, metric, lo, hi):
    lo, hi = check_window(lo, hi)
    predicate = PREDICATES[_pick(_METRIC, metric)]
    base_lo = max(DATA_START, lo - BASE_SPAN)
    inside, before = f"submitted_at >= {_lit(lo)}", f"submitted_at < {_lit(lo)}"
    return (
        "-- tool:issuer_compare\n"
        "select debtor_agent as issuer, grouping(debtor_agent) as is_net,\n"
        f"  count_if({inside}) as n,\n"
        f"  {_rate(predicate, inside)} as window_rate,\n"
        f"  {_rate(predicate, before)} as base_rate\n"
        f"{_where(run_id, base_lo, hi)}\n"
        "group by grouping sets ((debtor_agent), ())\n"
        f"order by grouping(debtor_agent) desc, debtor_agent limit {ISSUER_LIMIT}"
    )


def series(run_id, issuer, metric, lo, hi, bucket):
    lo, hi = check_window(lo, hi)
    predicate = PREDICATES[_pick(_METRIC, metric)]
    who = f" and debtor_agent = '{_pick(_ISSUER, issuer)}'"
    _check_buckets(lo, hi, bucket)
    return (
        "-- tool:series\n"
        f"select {_bucket_sql(bucket)} as t, count(*) as n, {_rate(predicate)} as rate\n"
        f"{_where(run_id, lo, hi, who)}\n"
        f"group by 1 order by 1 limit {MAX_BUCKETS}"
    )


def creditor_spread(run_id, issuer, lo, hi):
    lo, hi = check_window(lo, hi)
    who = f" and debtor_agent = '{_pick(_ISSUER, issuer)}'"
    base_lo = max(DATA_START, lo - BASE_SPAN)
    return (
        "-- tool:creditor_spread\n"  # noqa: S608 - only validated values are inlined
        "with c as (\n"
        f"  select creditor_account, count_if(submitted_at >= {_lit(lo)}) as wn,\n"
        f"    count_if(submitted_at < {_lit(lo)}) as bn\n"
        f"  {_where(run_id, base_lo, hi, who)}\n"
        "  group by creditor_account\n"
        "), r as (\n"
        "  select wn, bn, row_number() over (order by wn desc, creditor_account) as rk from c\n"
        ")\n"
        "select coalesce(sum(wn), 0) as n, count_if(wn > 0) as distinct_creditors,\n"
        "  cast(sum(if(rk = 1, wn, 0)) as double) / nullif(sum(wn), 0) as top1_share,\n"
        "  cast(sum(if(rk <= 10, wn, 0)) as double) / nullif(sum(wn), 0) as top10_share,\n"
        "  cast(count_if(bn > 0) as double) / nullif(sum(bn), 0) as base_distinct_per_payment,\n"
        "  cast(count_if(wn > 0) as double) / nullif(sum(wn), 0) as window_distinct_per_payment\n"
        "from r limit 1"
    )


def volume_profile(run_id, issuer, lo, hi, bucket):
    lo, hi = check_window(lo, hi)
    name = _pick(_ISSUER, issuer)
    _check_buckets(lo, hi, bucket)
    return (
        "-- tool:volume_profile\n"
        f"select {_bucket_sql(bucket)} as t,\n"
        f"  count_if(debtor_agent = '{name}') as n, count(*) as net_n\n"
        f"{_where(run_id, lo, hi)}\n"
        f"group by 1 order by 1 limit {MAX_BUCKETS}"
    )
