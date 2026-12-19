"""The Bedrock Converse client of the live sweep (plan 14.3b-3, ADR 0025 decisions 3 and 6).

This is the ONLY file in the agent_eval package that may use boto3, and only through a lazy
import inside `make_runtime` (a test enforces both). CI and every offline path never import it.

The runtime is a seam: `BedrockClient` only needs an object with a `converse(**kwargs)` method
that returns the Converse response shape. Tests pass a fake. `make_runtime` builds the real one:
it assumes the role `cerberus-ops-agent` through STS with the caller's own session. The role
ARN is built at run time from the caller's account id. It is never written to a file or printed.

Settings: region us-east-1, temperature 0, maxTokens 600, botocore `total_max_attempts=1` (one
try in all, no hidden retry that bills; `max_attempts` would count retries AFTER the first try,
so it is not used), short timeouts. The STS and Bedrock clients share these settings.
The model/profile id is passed in; there is no default.

18.8 PR A: `make_runtime` takes the region, the role name and the session seconds as arguments.
The defaults are the 14.3b-3 values, so the sweep is unchanged. `BedrockClient.converse_turn`
is the multi-turn call of the triage tool loop (toolConfig in, the assistant message out), and
`tool_result_message` builds the user message that returns a tool result.
"""

import os
import re

from .prompt import MAX_OUTPUT_TOKENS

REGION = "us-east-1"
ROLE_NAME = "cerberus-ops-agent"
SESSION_NAME = "cerberus-agent-eval"
SESSION_SECONDS = 900  # the shortest an STS session may last
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 30
# An id such as "us.<vendor>.<model>-v1:0". An ARN (it holds an account id) does not fit.
REGION_RE = re.compile(r"[a-z]{2}-[a-z]+-[0-9]")
PROFILE_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9.\-]{2,120}(:[0-9]{1,3})?")


def _error_name(exc):
    """The exception type, plus the AWS error code when it is a plain word (no ARN, no text)."""
    name = type(exc).__name__
    code = None
    response = getattr(exc, "response", None)
    if isinstance(response, dict) and isinstance(response.get("Error"), dict):
        code = response["Error"].get("Code")
    text = name
    if isinstance(code, str) and re.fullmatch(r"[A-Za-z]{3,64}", code):
        text = f"{name} ({code})"
    # Opt in with CERBERUS_AI_SHOW_ERROR=1 to also print AWS's own message, masked and cut.
    if os.environ.get("CERBERUS_AI_SHOW_ERROR") == "1" and isinstance(response, dict):
        message = (response.get("Error") or {}).get("Message")
        if isinstance(message, str):
            message = re.sub(r"arn:[^\s'\"]+", "<arn>", message)
            message = re.sub(r"\d{12}", "<account>", message)
            message = re.sub(r"[^\x20-\x7e]", "?", message)[:240]
            text += f": {message}"
    return text


class BedrockError(RuntimeError):
    """A client or setup failure. The text is fixed: it never echoes a reply or an ARN."""


def check_profile_id(profile_id):
    if not isinstance(profile_id, str) or not PROFILE_ID_RE.fullmatch(profile_id):
        raise BedrockError(
            "the profile id must be an id (letters, digits, dots, dashes), not an ARN"
        )
    if re.search(r"\d{12}", profile_id):
        raise BedrockError("the profile id must not hold an account number")
    return profile_id


def check_region(region):
    if not isinstance(region, str) or not REGION_RE.fullmatch(region):
        raise BedrockError("the region must look like us-east-1")
    return region


def tool_result_message(tool_use_id, text):
    """The user message that returns one tool result to the model (Converse shape)."""
    return {
        "role": "user",
        "content": [{"toolResult": {"toolUseId": tool_use_id, "content": [{"text": text}]}}],
    }


class BedrockClient:
    """One Converse call: `complete(system, user) -> (text, input_tokens, output_tokens)`."""

    def __init__(self, runtime, profile_id):
        self._runtime = runtime
        self.profile_id = check_profile_id(profile_id)

    def complete(self, system, user):
        try:
            response = self._runtime.converse(
                modelId=self.profile_id,
                system=[{"text": system}],
                messages=[{"role": "user", "content": [{"text": user}]}],
                inferenceConfig={"temperature": 0, "maxTokens": MAX_OUTPUT_TOKENS},
            )
        except Exception as exc:  # fixed text only: the message may hold an ARN
            raise BedrockError(f"the Converse call failed: {_error_name(exc)}") from exc
        return _unpack(response)

    def converse_turn(self, system, messages, tool_config, max_tokens):
        """One turn of a tool conversation.

        Returns {"message", "stop_reason", "input_tokens", "output_tokens"}. The message is the
        assistant message (text and toolUse blocks) to append to the conversation.
        """
        try:
            response = self._runtime.converse(
                modelId=self.profile_id,
                system=[{"text": system}],
                messages=messages,
                toolConfig=tool_config,
                inferenceConfig={"temperature": 0, "maxTokens": max_tokens},
            )
        except Exception as exc:  # fixed text only: the message may hold an ARN
            raise BedrockError(f"the Converse call failed: {_error_name(exc)}") from exc
        try:
            message = response["output"]["message"]
            usage = response["usage"]
            if message["role"] != "assistant" or not isinstance(message["content"], list):
                raise TypeError
            return {
                "message": message,
                "stop_reason": str(response["stopReason"]),
                "input_tokens": _count(usage["inputTokens"]),
                "output_tokens": _count(usage["outputTokens"]),
            }
        except (KeyError, TypeError) as exc:
            raise BedrockError("the reply has an unexpected shape") from exc


def _count(value):
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise BedrockError("the reply has no usable token count")
    return value


def _unpack(response):
    try:
        parts = response["output"]["message"]["content"]
        text = "".join(p["text"] for p in parts if isinstance(p, dict) and "text" in p)
        usage = response["usage"]
        return text, _count(usage["inputTokens"]), _count(usage["outputTokens"])
    except (KeyError, TypeError) as exc:
        raise BedrockError("the reply has an unexpected shape") from exc


def retry_settings():
    """The botocore `retries` dict. Pure (no boto3). `total_max_attempts=1` means one try in all."""
    return {"total_max_attempts": 1, "mode": "standard"}


def make_runtime(
    region=REGION, role_name=ROLE_NAME, session_seconds=SESSION_SECONDS
):  # pragma: no cover - needs AWS; the live sweep only
    """The real bedrock-runtime client, with credentials from the assumed role.

    The defaults are the 14.3b-3 sweep values. The triage run passes its own region and role.
    """
    check_region(region)
    if not isinstance(role_name, str) or not re.fullmatch(r"[A-Za-z0-9+=,.@_-]{1,64}", role_name):
        raise BedrockError("the role name is not valid")
    if isinstance(session_seconds, bool) or not isinstance(session_seconds, int):
        raise BedrockError("the session seconds must be a whole number")
    if not SESSION_SECONDS <= session_seconds <= 3600:
        raise BedrockError("the session seconds must be from 900 to 3600")
    import boto3  # lazy: the only boto3 import in the package
    from botocore.config import Config

    cfg = Config(
        region_name=region,
        retries=retry_settings(),
        connect_timeout=CONNECT_TIMEOUT,
        read_timeout=READ_TIMEOUT,
    )
    try:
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
            "bedrock-runtime",
            config=cfg,
            aws_access_key_id=creds["AccessKeyId"],
            aws_secret_access_key=creds["SecretAccessKey"],
            aws_session_token=creds["SessionToken"],
        )
    except Exception as exc:  # fixed text only: never echo an ARN or a key
        raise BedrockError(f"cannot assume the agent role: {_error_name(exc)}") from exc
