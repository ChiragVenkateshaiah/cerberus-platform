"""The read-only Athena reader of the triage tools (plan 18.8 PR B, ADR 0032 Decision 8).

This is the ONLY file in the triage package that may use boto3, and only through a lazy import
inside `make_athena` (a test enforces both). CI and every offline path never import it.

`AthenaReader.query(name, sql)` runs ONE select through the shared guard and poll loop of
transform/rtr/rtr_athena.py (select only, workgroup cerberus_kelvora, database kelvora, a stop
of the open query on a timeout). The agent role may write Athena results only under
s3://<results>/agent/ (ADR 0032 Decision 8), so every query passes OutputLocation
s3://<results bucket>/agent/. The bucket comes from the environment variable
KELVORA_ATHENA_RESULTS_BUCKET, is checked by a regex and is never printed. Every error text is
fixed: it holds no SQL, no bucket and no ARN.

`make_athena` assumes the role cerberus-kelvora-triage-agent with the caller's own session, like
agent_eval.bedrock.make_runtime. The role ARN is built at run time from the caller's account id
and is never written to a file or printed. Needs transform/rtr on PYTHONPATH (rtr_athena).
"""

import re
import time

import rtr_athena

from agent_eval.bedrock import SESSION_SECONDS, check_region, retry_settings

REGION = "ca-central-1"
ROLE_NAME = "cerberus-kelvora-triage-agent"
SESSION_NAME = "cerberus-triage-athena"
BUCKET_ENV = "KELVORA_ATHENA_RESULTS_BUCKET"
BUCKET_RE = re.compile(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]")
RESULTS_PREFIX = "agent/"
TIMEOUT = 60.0
POLL_SECONDS = 0.5
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 30
NAME_RE = re.compile(r"[a-z][a-z_]{0,31}")


class ReaderError(RuntimeError):
    """A setup or query failure. The text is fixed (never SQL, a bucket or an ARN)."""


def check_bucket(bucket):
    if not isinstance(bucket, str) or not BUCKET_RE.fullmatch(bucket) or ".." in bucket:
        raise ReaderError(f"{BUCKET_ENV} is missing or not a valid bucket name")
    return bucket


def bucket_from_env(env):
    return check_bucket(env.get(BUCKET_ENV))


class AthenaReader:
    """One select at a time. `run_fn(client, sql, **kw)` is a seam for tests."""

    def __init__(
        self,
        client,
        results_bucket,
        run_fn=None,
        timeout=TIMEOUT,
        interval=POLL_SECONDS,
        sleep=time.sleep,
        clock=time.monotonic,
    ):
        self._client = client
        self._output = f"s3://{check_bucket(results_bucket)}/{RESULTS_PREFIX}"
        self._run = run_fn or rtr_athena.run_query
        self._kw = {"timeout": timeout, "interval": interval, "sleep": sleep, "clock": clock}

    def query(self, name, sql):
        """The rows of one select as a list of dicts of strings (or None). Fixed-text errors."""
        if not isinstance(name, str) or not NAME_RE.fullmatch(name):
            raise ReaderError("the query name is not valid")
        if not isinstance(sql, str) or not sql.startswith(f"-- tool:{name}\n"):
            raise ReaderError("the query does not carry its tool marker")
        try:
            return self._run(self._client, sql, output_location=self._output, **self._kw)
        except Exception as exc:  # the message may hold SQL, a bucket or an ARN
            raise ReaderError(
                f"the Athena query failed: {rtr_athena.describe_error(exc)}"
            ) from None


def make_athena(
    region=REGION, role_name=ROLE_NAME, session_seconds=SESSION_SECONDS
):  # pragma: no cover - needs AWS; the owner's laptop only
    """The real athena client, with credentials from the assumed triage agent role."""
    check_region(region)
    if not isinstance(role_name, str) or not re.fullmatch(r"[A-Za-z0-9+=,.@_-]{1,64}", role_name):
        raise ReaderError("the role name is not valid")
    try:
        import boto3  # lazy: the only boto3 import in the triage package
        from botocore.config import Config

        cfg = Config(
            region_name=region,
            retries=retry_settings(),
            connect_timeout=CONNECT_TIMEOUT,
            read_timeout=READ_TIMEOUT,
        )
        session = boto3.Session(region_name=region)
        sts = session.client("sts", config=cfg)
        account = sts.get_caller_identity()["Account"]
        role_arn = f"arn:aws:iam::{account}:role/{role_name}"
        creds = sts.assume_role(
            RoleArn=role_arn,
            RoleSessionName=SESSION_NAME,
            DurationSeconds=session_seconds,
        )["Credentials"]
        return session.client(
            "athena",
            config=cfg,
            aws_access_key_id=creds["AccessKeyId"],
            aws_secret_access_key=creds["SecretAccessKey"],
            aws_session_token=creds["SessionToken"],
        )
    except Exception as exc:  # fixed text only: never echo an ARN or a key
        raise ReaderError(f"cannot assume the triage agent role: {type(exc).__name__}") from None
