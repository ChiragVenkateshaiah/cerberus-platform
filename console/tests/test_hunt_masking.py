"""Hunt (S5): masking is applied once at the write, and again where a text is shown. A text that
one pass leaves partly unmasked is stored in the clear in the session file.

The known shapes are strict xfail tests (BUG-7). The same masking runs in tool output, the user
message and the decision note, so a single pass has to be enough.
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import json

import pytest
from cerberus_core import masking
from test_hunt_support import (  # noqa: F401  (fixtures)
    block_outside_loopback,
    data,
    make,
    new_session,
    send,
    tmp_home,
    wait_idle,
)

from cerberus_investigator import loop

GLUED_EMAILS = "alice@example.com-bob@example.com"
ACCOUNT_THEN_POOL = "111111111111us-east-1_AbC123"
BASE64_THEN_ARN = "Zm9v" * 10 + "arn:aws:s3:::b"


def test_one_pass_masks_each_plain_shape(tmp_path):
    for text, hidden in (
        ("alice@example.com", "alice@example.com"),
        ("123456789012", "123456789012"),
        ("AKIAIOSFODNN7EXAMPLE", "AKIAIOSFODNN7EXAMPLE"),
        ("arn:aws:s3:::bucket", "arn:aws:s3:::bucket"),
        ("w" * 100, "w" * 100),
    ):
        assert hidden not in masking.mask(text)


@pytest.mark.xfail(
    strict=True,
    reason="fixed by F-CORE (mask fixed point): remove this marker when that PR is merged",
)
@pytest.mark.parametrize("text", [GLUED_EMAILS, ACCOUNT_THEN_POOL, BASE64_THEN_ARN])
def test_masking_twice_changes_nothing(text):
    once = masking.mask(text)
    assert masking.mask(once) == once


@pytest.mark.xfail(
    strict=True,
    reason="fixed by F-CORE (mask fixed point): remove this marker when that PR is merged",
)
def test_a_stored_user_message_holds_no_address_in_the_clear(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    assert send(client, sid, GLUED_EMAILS).status_code == 202
    wait_idle(client, sid)
    stored = next(r for r in inv.store.records(sid) if r["t"] == "user")["text"]
    assert "bob@example.com" not in stored and "alice@example.com" not in stored


def test_the_history_shows_the_second_pass_so_the_view_is_clean(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    send(client, sid, GLUED_EMAILS)
    page = wait_idle(client, sid)
    assert "bob@example.com" not in json.dumps(page) and "alice@example.com" not in json.dumps(page)


def test_loop_bounded_is_stable_for_the_plain_secret_shapes():
    for text in (
        "AKIAIOSFODNN7EXAMPLE",
        "123456789012",
        "token=abcdefghijklmnopqrstuvwxyz0123456789",
    ):
        once = loop.bounded(text, 4096)[0]
        assert loop.bounded(once, 4096)[0] == once
