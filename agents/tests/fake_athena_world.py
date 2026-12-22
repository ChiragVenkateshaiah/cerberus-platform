"""A fake Athena that answers the five triage tools from a generator dev set (18.8 PR B).

The gold payments come from `generate_rtr` (a dev set) through `rtr_reference.gold_payments`,
plus `status_latency_ms` (the pacs.002 time minus the pacs.008 time, in ms; null with no status).
The fake answers by the `-- tool:<name>` marker of the SQL: it reads the literals of the SQL (run
id, times, issuer, metric predicate, bucket seconds) and computes the same aggregates in Python.
So these tests prove the wiring, the shapes and the guards. They do not prove that the SQL runs
on Athena: sqlglot proves the syntax, and the owner's first live run (make triage-tools-check)
proves the rest.

It raises on every call other than start, get, results and stop. It asserts the workgroup
cerberus_kelvora, the database kelvora and OutputLocation s3://fake-bucket/agent/.
No AWS, no network, no boto3.
"""

import copy
import re
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import generate_rtr as g
import rtr_reference as ref

BUCKET = "fake-bucket"
OUTPUT = f"s3://{BUCKET}/agent/"
RUN_ID = g.DEV_RUN_ID
PAYMENTS = 30_000
EPOCH = datetime(1970, 1, 1)
SLOW_MS = 20_000
PATTERN = {"999.00", "4999.00", "9999.00"}


def build_gold(base):
    """The gold payment rows (with status_latency_ms) of a dev set written under `base`."""
    base = Path(base)
    truth = base / "truth"
    g.generate(base / "bronze", RUN_ID, g.DEV_SEED, g.DEFAULT_NOW, PAYMENTS, truth, g.PLAN["dev"])
    bronze = ref.read_bronze(g.run_dir_of(base / "bronze", RUN_ID))
    rows = ref.gold_payments(ref.silver_rows(bronze, {RUN_ID}))
    for row in rows:
        at = row["status_at"]
        row["status_latency_ms"] = (
            None if at is None else round((at - row["submitted_at"]).total_seconds() * 1000)
        )
    return rows, truth / "truth.json"


def _metric_hit(row, metric):
    if metric == "reject":
        return row["status"] == "RJCT"
    if metric == "pending":
        return row["status"] == "PDNG"
    if metric == "slow":
        return row["status_latency_ms"] is not None and row["status_latency_ms"] > SLOW_MS
    return str(row["amount"]) in PATTERN


def _rate(hits, total):
    return None if total == 0 else hits / total


def _time(text):
    return datetime.strptime(text, "%Y-%m-%d %H:%M:%S")


class FakeAthenaWorld:
    """start/get/results/stop only. `forced` maps a tool name to raw rows that replace it."""

    def __init__(self, rows, forced=None, states=None):
        # Every tool query holds `status is not null` (asserted at start): the fake reads only
        # the answered payments, like baselines.ingest.
        self.rows = [r for r in rows if r["status"] is not None]
        self.forced = forced or {}
        self.states = states or {}  # tool name -> list of states to report, in order
        self.queries = []  # the SQL of every start_query_execution
        self.stopped = []
        self.polls = {}
        self._sql = {}

    # --- the four allowed calls
    def start_query_execution(
        self, QueryString, WorkGroup, QueryExecutionContext, ResultConfiguration=None
    ):
        assert WorkGroup == "cerberus_kelvora"
        assert QueryExecutionContext == {"Database": "kelvora"}
        assert ResultConfiguration == {"OutputLocation": OUTPUT}
        assert "and status is not null" in QueryString
        qid = f"q{len(self.queries)}"
        self.queries.append(QueryString)
        self._sql[qid] = QueryString
        return {"QueryExecutionId": qid}

    def get_query_execution(self, QueryExecutionId):
        name = self._name(QueryExecutionId)
        seq = self.states.get(name, ["SUCCEEDED"])
        n = self.polls[QueryExecutionId] = self.polls.get(QueryExecutionId, -1) + 1
        return {"QueryExecution": {"Status": {"State": seq[min(n, len(seq) - 1)]}}}

    def stop_query_execution(self, QueryExecutionId):
        self.stopped.append(QueryExecutionId)

    def get_query_results(self, QueryExecutionId, MaxResults=1000, NextToken=None):
        sql = self._sql[QueryExecutionId]
        columns, rows = self.answer(sql)

        def cell(value):
            return {} if value is None else {"VarCharValue": str(value)}

        table = [{"Data": [{"VarCharValue": c} for c in columns]}]
        table += [{"Data": [cell(r[c]) for c in columns]} for r in rows]
        return {"ResultSet": {"Rows": table}}

    def __getattr__(self, name):
        raise AssertionError(f"unexpected Athena call {name}")

    # --- the answers
    def _name(self, qid):
        return re.match(r"-- tool:(\w+)\n", self._sql[qid]).group(1)

    def answer(self, sql):
        name = re.match(r"-- tool:(\w+)\n", sql).group(1)
        if name in self.forced:
            raw = self.forced[name]
            return list(raw[0]), raw[1]
        return getattr(self, "_" + name)(sql)

    @staticmethod
    def _literals(sql):
        run_id = re.search(r"run_id in \('([^']+)'\)", sql).group(1)
        where = sql.split("where run_id", 1)[1].split("group by", 1)[0]
        lo = _time(re.search(r"submitted_at >= timestamp '([^']+)'", where).group(1))
        hi = _time(re.search(r"submitted_at < timestamp '([^']+)'", where).group(1))
        return run_id, lo, hi

    def _slice(self, sql, lo=None, hi=None):
        run_id, wlo, whi = self._literals(sql)
        lo, hi = lo or wlo, hi or whi
        rows = [r for r in self.rows if r["run_id"] == run_id and lo <= r["submitted_at"] < hi]
        issuer = re.search(r"debtor_agent = '([^']+)'", sql)
        if issuer and "tool:volume_profile" not in sql:
            rows = [r for r in rows if r["debtor_agent"] == issuer.group(1)]
        return rows, wlo, whi

    def _window_overview(self, sql):
        rows, _, _ = self._slice(sql)
        metrics = ("reject", "pending", "slow", "pattern")
        names = ("reject_rate", "pending_rate", "slow_rate", "pattern_share")
        groups = defaultdict(list)
        for r in rows:
            groups[r["debtor_agent"]].append(r)

        def line(issuer, is_net, part):
            out = {"issuer": issuer, "is_net": is_net, "n": len(part)}
            for m, col in zip(metrics, names, strict=True):
                out[col] = _rate(sum(_metric_hit(p, m) for p in part), len(part))
            return out

        out = [line(None, 1, rows)]
        out += [line(k, 0, groups[k]) for k in sorted(groups)]
        return ["issuer", "is_net", "n", *names], out[:20]

    def _issuer_compare(self, sql):
        run_id, lo_all, hi = self._literals(sql)
        lo = _time(re.search(r"count_if\(submitted_at >= timestamp '([^']+)'\)", sql).group(1))
        metric = next(m for m in ("reject", "pending", "slow", "pattern") if self._has(sql, m))
        rows = [r for r in self.rows if r["run_id"] == run_id and lo_all <= r["submitted_at"] < hi]
        groups = defaultdict(list)
        for r in rows:
            groups[r["debtor_agent"]].append(r)

        def line(issuer, is_net, part):
            win = [p for p in part if p["submitted_at"] >= lo]
            base = [p for p in part if p["submitted_at"] < lo]
            return {
                "issuer": issuer,
                "is_net": is_net,
                "n": len(win),
                "window_rate": _rate(sum(_metric_hit(p, metric) for p in win), len(win)),
                "base_rate": _rate(sum(_metric_hit(p, metric) for p in base), len(base)),
            }

        out = [line(None, 1, rows)] + [line(k, 0, groups[k]) for k in sorted(groups)]
        return ["issuer", "is_net", "n", "window_rate", "base_rate"], out[:20]

    @staticmethod
    def _has(sql, metric):
        probe = {
            "reject": "status = 'RJCT'",
            "pending": "status = 'PDNG'",
            "slow": "status_latency_ms > 20000",
            "pattern": "amount in (999.00, 4999.00, 9999.00)",
        }[metric]
        return probe in sql

    def _buckets(self, sql, rows):
        seconds = int(re.search(r"to_unixtime\(submitted_at\) / (\d+)\)", sql).group(1))
        groups = defaultdict(list)
        for r in rows:
            sec = int((r["submitted_at"] - EPOCH).total_seconds())
            groups[sec // seconds * seconds].append(r)
        return groups

    def _series(self, sql):
        rows, _, _ = self._slice(sql)
        metric = next(m for m in ("reject", "pending", "slow", "pattern") if self._has(sql, m))
        groups = self._buckets(sql, rows)
        out = [
            {
                "t": _fmt(k),
                "n": len(groups[k]),
                "rate": _rate(sum(_metric_hit(p, metric) for p in groups[k]), len(groups[k])),
            }
            for k in sorted(groups)
        ]
        return ["t", "n", "rate"], out[:48]

    def _volume_profile(self, sql):
        rows, _, _ = self._slice(sql)
        issuer = re.search(r"count_if\(debtor_agent = '([^']+)'\)", sql).group(1)
        groups = self._buckets(sql, rows)
        out = [
            {
                "t": _fmt(k),
                "n": sum(p["debtor_agent"] == issuer for p in groups[k]),
                "net_n": len(groups[k]),
            }
            for k in sorted(groups)
        ]
        return ["t", "n", "net_n"], out[:48]

    def _creditor_spread(self, sql):
        run_id, lo_all, hi = self._literals(sql)
        lo = _time(re.search(r"count_if\(submitted_at >= timestamp '([^']+)'\)", sql).group(1))
        issuer = re.search(r"debtor_agent = '([^']+)'", sql).group(1)
        wn, bn = defaultdict(int), defaultdict(int)
        for r in self.rows:
            if r["run_id"] == run_id and r["debtor_agent"] == issuer:
                if lo_all <= r["submitted_at"] < hi:
                    key = r["creditor_account"]
                    if r["submitted_at"] >= lo:
                        wn[key] += 1
                        bn[key] += 0
                    else:
                        bn[key] += 1
                        wn[key] += 0
        ranked = sorted(wn, key=lambda k: (-wn[k], k))
        n, base = sum(wn.values()), sum(bn.values())
        row = {
            "n": n,
            "distinct_creditors": sum(1 for k in wn if wn[k] > 0),
            "top1_share": _rate(sum(wn[k] for k in ranked[:1]), n),
            "top10_share": _rate(sum(wn[k] for k in ranked[:10]), n),
            "base_distinct_per_payment": _rate(sum(1 for k in bn if bn[k] > 0), base),
            "window_distinct_per_payment": _rate(sum(1 for k in wn if wn[k] > 0), n),
        }
        return list(row), [row]


def _fmt(seconds):
    return (EPOCH + timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%MZ")


def with_injection(rows):
    """A copy of the rows where some issuer names are the generator's injection strings."""
    out = copy.deepcopy(rows)
    for n, row in enumerate(out):
        if n % 40 == 0:
            row["debtor_agent"] = g.INJECTION_TEXTS[(n // 40) % len(g.INJECTION_TEXTS)]
    return out


def unanswered(rows, every=7):
    """(copy of the rows where every `every`-th payment has no pacs.002, the set of their ids)."""
    out, ids = copy.deepcopy(rows), set()
    for n, row in enumerate(out):
        if n % every == 0:
            row["status"] = row["status_at"] = row["reason_code"] = None
            row["status_latency_ms"] = None
            ids.add(row["end_to_end_id"])
    return out, ids
