"""Cerberus 18.6 PR C -- a small read-only Athena helper for the rtr checks.

Used by rtr_data_quality.py and reconcile.py. It runs SELECT or WITH queries in the
workgroup cerberus_kelvora, polls them to a timeout and pages the results into dicts. It
fails closed: a FAILED or CANCELLED query, a timeout or a query that is not a SELECT raises
AthenaError. The error text holds the check name and the state, never the SQL, a bucket
or an ARN.

The calls it makes are start_query_execution, get_query_execution, get_query_results and,
only after a failure, stop_query_execution.
boto3 is not imported here; the caller passes the client.
"""

import re
import time

WORKGROUP = "cerberus_kelvora"
DATABASE = "kelvora"
DEFAULT_TIMEOUT = 300.0
POLL_SECONDS = 1.0
PAGE_SIZE = 1000

# The pattern of rtr_load.RUN_ID_RE, but ending in \Z: `$` also matches before a final newline.
RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")

_FORBIDDEN = re.compile(
    r"\b(insert|update|delete|drop|create|alter|merge|unload|msck|grant|revoke|call|execute)\b",
    re.IGNORECASE,
)
_COMMENT = re.compile(r"--[^\n]*|/\*.*?\*/", re.DOTALL)
_STRING = re.compile(r"'(?:[^']|'')*'")


class AthenaError(Exception):
    pass


def describe_error(exc: Exception) -> str:
    """A short, safe label for an exception: never the message, which can hold an ARN."""
    code = ""
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        code = str(response.get("Error", {}).get("Code", ""))
    if code.startswith("AccessDenied") or code == "UnauthorizedOperation":
        return "AccessDenied"
    return type(exc).__name__


def assert_select_only(sql: str) -> None:
    """Refuse anything that is not one SELECT or WITH statement."""
    body = _STRING.sub("''", _COMMENT.sub(" ", sql)).strip()
    body = body[:-1].rstrip() if body.endswith(";") else body
    if not re.match(r"(?is)^(select|with)\b", body):
        raise AthenaError("query is not a SELECT or WITH statement")
    if ";" in body or _FORBIDDEN.search(body):
        raise AthenaError("query holds a second statement or a write keyword")


def run_id_list(run_ids) -> str:
    """The in-list of validated run_id literals, e.g. 'a', 'b'. Projection needs literals."""
    ids = list(run_ids)
    if not ids or not all(isinstance(r, str) and RUN_ID_RE.match(r) for r in ids):
        raise AthenaError("run_id list is empty or holds an invalid id")
    return ", ".join(f"'{r}'" for r in ids)


def _fetch(athena, query_id: str) -> list:
    rows, header, token = [], None, None
    while True:
        kwargs = {"QueryExecutionId": query_id, "MaxResults": PAGE_SIZE}
        if token:
            kwargs["NextToken"] = token
        page = athena.get_query_results(**kwargs)
        data = page["ResultSet"]["Rows"]
        if header is None:  # the first row of the first page names the columns
            header = [c.get("VarCharValue") for c in data[0]["Data"]]
            data = data[1:]
        for row in data:
            values = [c.get("VarCharValue") for c in row["Data"]]
            rows.append(dict(zip(header, values, strict=False)))
        token = page.get("NextToken")
        if not token:
            return rows


def run_queries(
    athena,
    queries: dict,
    timeout: float = DEFAULT_TIMEOUT,
    interval: float = POLL_SECONDS,
    sleep=time.sleep,
    clock=time.monotonic,
    output_location=None,
) -> dict:
    """Start every query, poll them together, return {name: rows}. Fail closed.

    `output_location` (an s3:// URI) is sent as ResultConfiguration.OutputLocation only when set.
    The triage agent role may write results under s3://<results>/agent/ only (18.8 PR B).

    On a failure, a timeout or an error, the queries already started are stopped on a best
    effort basis (_stop_open). If a stop fails they finish and cost cents.
    """
    for sql in queries.values():
        assert_select_only(sql)
    ids = {}
    extra = {}
    if output_location is not None:
        extra["ResultConfiguration"] = {"OutputLocation": output_location}
    try:
        for name, sql in queries.items():
            ids[name] = athena.start_query_execution(
                QueryString=sql,
                WorkGroup=WORKGROUP,
                QueryExecutionContext={"Database": DATABASE},
                **extra,
            )["QueryExecutionId"]
        deadline = clock() + timeout
        pending = set(ids)
        while pending:
            for name in sorted(pending):
                status = athena.get_query_execution(QueryExecutionId=ids[name])["QueryExecution"]
                state = status["Status"]["State"]
                if state == "SUCCEEDED":
                    pending.discard(name)
                elif state in ("QUEUED", "RUNNING"):
                    continue
                else:  # FAILED, CANCELLED or an unknown state
                    raise AthenaError(f"{name}: query state {state}")
            if pending:
                if clock() >= deadline:
                    raise AthenaError(
                        f"timeout after {timeout:g} s with {len(pending)} query(ies) open"
                    )
                sleep(interval)
    except BaseException:
        _stop_open(athena, ids)
        raise
    return {name: _fetch(athena, ids[name]) for name in queries}


def _stop_open(athena, ids: dict) -> None:
    """Best effort: stop every started query on a failure or timeout. Never raises.

    athena:StopQueryExecution is allowed on the workgroup by the E1 policy. A query that
    already finished ignores the stop. If a stop fails, that query still runs to the end
    and bills its scan (cents); the error is not reported.
    """
    for query_id in ids.values():
        try:
            athena.stop_query_execution(QueryExecutionId=query_id)
        except Exception:
            pass


def run_query(athena, sql: str, **kwargs) -> list:
    return run_queries(athena, {"query": sql}, **kwargs)["query"]
