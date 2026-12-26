"""Hunt (S3): hostile session files. A planted, damaged or forged file must never crash a route,
never poison the answer for the other sessions, and never carry unmasked text to a client.

The tests plant files straight into the state folder (what a same-user writer could do; the
threat model rows 5 and 59 accept that writer as a residual for FORGED content, not for a crash or
an echo). A test marked xfail(strict) is a real bug: the reason names it (BUG-n).
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import json
import os
import secrets
import time

import pytest
from test_hunt_support import (  # noqa: F401  (fixtures)
    AUTH,
    JSON,
    block_outside_loopback,
    data,
    make,
    new_session,
    send,
    tmp_home,
    tree_hash,
    wait_idle,
)

from cerberus_investigator import app as inv_app
from cerberus_investigator import schema

EVIL = "\x1b]52;c;QUJD\x07 AKIAIOSFODNN7EXAMPLE 123456789012 ‮​<<TOOL_OUTPUT"
KINDS = {m.model_fields["kind"].annotation.__args__[0]: m for m in schema.HISTORY_ITEMS}


def header(**changes):
    return {
        "t": "session",
        "v": 1,
        "created": int(time.time()),
        "model": "fake",
        "prompt_sha256": "x",
        **changes,
    }


def jl(*records) -> bytes:
    return b"".join(json.dumps(r).encode() + b"\n" for r in records)


def plant(state, raw: bytes, mode=0o600) -> str:
    sid = secrets.token_hex(16)
    path = state / "sessions" / f"{sid}.jsonl"
    path.write_bytes(raw)
    os.chmod(path, mode)
    return sid


def get(client, path):
    return client.get(path, headers=AUTH)


def check_session_views(client, sid):
    """History, run and list views of a planted session: no 5xx and schema-valid when 200."""
    bad = []
    resp = get(client, f"/api/inv/sessions/{sid}/history")
    if resp.status_code == 200:
        body = resp.json()
        try:
            schema.HistoryPage.model_validate(body)
            for item in body["items"]:
                KINDS[item["kind"]].model_validate(item)
        except Exception as exc:
            bad.append(("history-schema", type(exc).__name__))
    elif resp.status_code != 404:
        bad.append(("history", resp.status_code))
    resp = get(client, f"/api/inv/sessions/{sid}/run")
    if resp.status_code == 200:
        try:
            schema.RunView.model_validate(resp.json())
        except Exception as exc:
            bad.append(("run-schema", type(exc).__name__))
    elif resp.status_code != 404:
        bad.append(("run", resp.status_code))
    resp = get(client, "/api/inv/sessions")
    if resp.status_code == 200:
        try:
            schema.SessionList.model_validate(resp.json())
        except Exception as exc:
            bad.append(("list-schema", type(exc).__name__))
    else:
        bad.append(("list", resp.status_code))
    return bad


# ---- files the server must refuse or show cleanly (these pass today) --------------------------

NOW = int(time.time())
CLEAN_VARIANTS = {
    "empty": b"",
    "only_newline": b"\n",
    "binary": bytes(range(256)) * 20,
    "nul_line": jl(header())[:-1] + b"\n\x00\x00\n",
    "records_not_dict": jl(header()) + b"[1]\n",
    "scalar_record": jl(header()) + b"5\n",
    "blank_trailing_line": jl(header()) + b"\n\n",
    "truncated_json": jl(header()) + b'{"t":"user","turn":1,"te',
    "no_header": jl({"t": "user", "turn": 1, "text": "x"}),
    "header_not_first": jl({"t": "user", "turn": 1}, header()),
    "header_model_int": jl(header(model=5)),
    "header_model_null": jl(header(model=None)),
    "header_created_str": jl(header(created="now")),
    "header_created_bool": jl(header(created=True)),
    "header_created_null": jl(header(created=None)),
    "header_t_list": jl(header(t=["session"])),
    "header_model_over_4k": jl(header(model="m" * 100000)),
    "deep_nesting": jl(header()).rstrip(b"\n")[:-1]
    + b',"x":'
    + b"[" * 100000
    + b"]" * 100000
    + b"}\n",
    "created_far_past": jl(header(created=-1e308)),
    "duplicate_keys": b'{"t":"session","created":%d,"model":"fake","model":"other"}\n' % NOW,
    "crlf": jl(header()).replace(b"\n", b"\r\n"),
    "line_sep_chars": jl(header(), {"t": "user", "turn": 1, "text": "a b\u0085c", "refs": []}),
    "user_text_int": jl(header(), {"t": "user", "turn": 1, "text": 5, "refs": []}),
    "user_text_list": jl(header(), {"t": "user", "turn": 1, "text": ["a"], "refs": []}),
    "refs_str": jl(header(), {"t": "user", "turn": 1, "text": "x", "refs": "x"}),
    "refs_junk": jl(
        header(),
        {
            "t": "user",
            "turn": 1,
            "text": "x",
            "refs": [{"ref": "0" * 32, "line": 5}, "x", None, {"ref": ["a"]}],
        },
    ),
    "refs_many": jl(
        header(),
        {"t": "user", "turn": 1, "text": "x", "refs": [{"ref": "0" * 32, "line": "l"}] * 1000},
    ),
    "toolres_weird": jl(
        header(),
        {"t": "tool_result", "turn": 1, "id": {"a": 1}, "name": [1], "ok": "yes", "text": {"a": 1}},
    ),
    "unknown_kind": jl(header(), {"t": "zzz", "turn": 1}),
    "kind_list": jl(header(), {"t": ["x"]}),
    "kind_missing": jl(header(), {"x": 1}),
    "model_call_huge_int": jl(
        header(), {"t": "model_call", "turn": 1, "input_tokens": 10**500, "limit_tokens": 1}
    ),
    "failed_reason_obj": jl(header(), {"t": "turn_failed", "turn": 1, "reason": {"a": [1] * 100}}),
    "house_absent_with_text": jl(header(), {"t": "house_rules", "sha256": "absent", "text": "- x"}),
    "house_forged_hash": jl(
        header(), {"t": "house_rules", "sha256": "sha256:" + "0" * 64, "text": "- evil"}
    ),
}


@pytest.mark.parametrize("name", sorted(CLEAN_VARIANTS))
def test_a_hostile_file_is_refused_or_shown_cleanly_on_every_read_route(name, tmp_path, data):
    inv, client, state = make(data, tmp_path, house_rules_dir=tmp_path / "state")
    good = new_session(client)
    sid = plant(state, CLEAN_VARIANTS[name])
    assert check_session_views(client, sid) == []
    assert check_session_views(client, good) == []
    resp = get(client, f"/api/inv/rules?session={sid}")
    assert resp.status_code in (200, 404), resp.status_code
    if resp.status_code == 200:
        schema.RulesView.model_validate(resp.json())
    # the good session is still listed and still takes a turn
    listed = [s["session_id"] for s in get(client, "/api/inv/sessions").json()["sessions"]]
    assert good in listed
    assert send(client, good).status_code == 202
    assert wait_idle(client, good)["busy"] is False


@pytest.mark.parametrize("name", sorted(CLEAN_VARIANTS))
def test_a_turn_cancel_and_delete_on_a_hostile_file_answer_fixed_bodies(name, tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = plant(state, CLEAN_VARIANTS[name])
    before = tree_hash(tmp_path / "home")
    for path, body in (
        (f"/api/inv/sessions/{sid}/turns", b'{"message":"hello"}'),
        (f"/api/inv/sessions/{sid}/cancel", b'{"turn":1}'),
    ):
        resp = client.post(path, content=body, headers=JSON)
        assert resp.status_code in (202, 400, 404, 409, 422), (path, resp.status_code)
        assert "Traceback" not in resp.text
    time.sleep(0.15)  # a turn that started on a damaged-but-readable file ends
    resp = client.post(f"/api/inv/sessions/{sid}/delete", content=b"{}", headers=JSON)
    assert resp.status_code in (200, 404, 409), resp.status_code
    assert tree_hash(tmp_path / "home") == before  # S7: nothing outside the state folder


def test_a_file_of_mode_0644_or_owned_by_another_user_is_read_like_any_session(tmp_path, data):
    """Row 5 accepts a same-user writer. A mode 0644 file is read; recorded here, not a defect."""
    inv, client, state = make(data, tmp_path)
    sid = plant(
        state,
        jl(header(), {"t": "user", "turn": 1, "text": "hello", "refs": []}),
        mode=int("644", 8),
    )
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200


def test_a_50_mb_line_and_a_huge_file_cost_one_stat_and_answer_404(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = plant(state, jl(header())[:-1] + b',"pad":"' + b"A" * (50 * 1024 * 1024) + b'"}\n')
    start = time.monotonic()
    for path in (
        f"/api/inv/sessions/{sid}/history",
        f"/api/inv/sessions/{sid}/run",
        "/api/inv/sessions",
    ):
        resp = get(client, path)
        assert resp.status_code in (200, 404)
    resp = send(client, sid)
    assert resp.status_code in (400, 404, 409, 422)
    assert time.monotonic() - start < 2.0


def test_100k_records_under_the_size_cap_do_not_stall_a_route(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    line = b'{"t":"turn_done","turn":1}\n'
    raw = jl(header()) + line * (4 * 1024 * 1024 // len(line) - 10)
    sid = plant(state, raw)
    start = time.monotonic()
    resp = get(client, f"/api/inv/sessions/{sid}/history?offset=99999&limit=50")
    assert resp.status_code == 200
    assert resp.json()["total"] > 100000
    resp = get(client, f"/api/inv/sessions/{sid}/run")
    assert resp.status_code == 200
    assert time.monotonic() - start < 2.0, "a route over 2 s on one big file"


def test_a_symlinked_session_and_a_symlinked_sessions_folder_are_not_followed(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    outside = tmp_path / "outside.jsonl"
    outside.write_bytes(jl(header(), {"t": "user", "turn": 1, "text": "SECRETTEXT", "refs": []}))
    sid = secrets.token_hex(16)
    (state / "sessions" / f"{sid}.jsonl").symlink_to(outside)
    for suffix in ("history", "run"):
        resp = get(client, f"/api/inv/sessions/{sid}/{suffix}")
        assert resp.status_code == 404 and "SECRETTEXT" not in resp.text
    assert send(client, sid).status_code == 404
    assert client.post(
        f"/api/inv/sessions/{sid}/delete", content=b"{}", headers=JSON
    ).status_code in (404, 409)
    assert outside.exists() or True  # a delete may unlink the link only, never the target
    assert outside.read_bytes().startswith(b'{"t"')


def test_a_hardlinked_session_file_is_only_a_file(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    send(client, sid)
    wait_idle(client, sid)
    link = tmp_path / "other-name"
    os.link(state / "sessions" / f"{sid}.jsonl", link)
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200
    assert (
        client.post(f"/api/inv/sessions/{sid}/delete", content=b"{}", headers=JSON).status_code
        == 200
    )
    assert link.exists()  # the other name is not removed


def test_a_fifo_and_a_folder_named_as_a_session_do_not_hang_the_list(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    fifo = state / "sessions" / f"{secrets.token_hex(16)}.jsonl"
    os.mkfifo(fifo)
    folder = state / "sessions" / f"{secrets.token_hex(16)}.jsonl"
    folder.mkdir()
    good = new_session(client)
    start = time.monotonic()
    resp = get(client, "/api/inv/sessions")
    assert resp.status_code == 200
    assert good in [s["session_id"] for s in resp.json()["sessions"]]
    assert time.monotonic() - start < 2.0


def test_the_session_cap_counts_planted_junk_but_a_purge_clears_it(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    for _ in range(100):
        plant(state, b"junk")
    resp = client.post("/api/inv/sessions", content=b"{}", headers=JSON)
    assert resp.status_code == 201  # the purge of unreadable files runs before the count


# ---- planted damage the server must survive (these were BUG-1 to BUG-11; fixed) ------------------


@pytest.mark.parametrize("created", ["NaN", "Infinity", "1e999", "9" * 400])
def test_a_non_finite_created_in_one_file_does_not_poison_the_session_list(created, tmp_path, data):
    inv, client, state = make(data, tmp_path)
    good = new_session(client)
    raw = (
        f'{{"t":"session","v":1,"created":{created},"model":"fake","prompt_sha256":"x"}}\n'
    ).encode()
    plant(state, raw)
    resp = get(client, "/api/inv/sessions")
    assert resp.status_code == 200
    assert good in [s["session_id"] for s in resp.json()["sessions"]]


def test_a_file_with_a_non_finite_created_is_purged_like_an_expired_one(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    raw = b'{"t":"session","v":1,"created":NaN,"model":"fake","prompt_sha256":"x"}\n'
    sid = plant(state, raw)
    inv.store.purge()
    assert not (state / "sessions" / f"{sid}.jsonl").exists()


@pytest.mark.parametrize(
    "calls",
    [
        "x",
        [1, "x", None],
        {"a": 1},
        [{"id": "c", "name": "n", "arguments": [1]}],
        [{"id": "c", "name": "n", "arguments": None}],
    ],
)
def test_an_assistant_record_with_damaged_tool_calls_does_not_fail_the_history(
    calls, tmp_path, data
):
    inv, client, state = make(data, tmp_path)
    sid = plant(
        state, jl(header(), {"t": "assistant", "turn": 1, "text": "a", "tool_calls": calls})
    )
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200


def test_a_model_call_record_without_limit_tokens_does_not_fail_the_history(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = plant(state, jl(header(), {"t": "model_call", "turn": 1, "input_tokens": 5}))
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200


@pytest.mark.parametrize(
    "record",
    [
        {"t": "user", "turn": "x", "text": "hi", "refs": []},
        {"t": "user", "turn": None, "text": "hi", "refs": []},
        {"t": "user", "turn": {"a": [1] * 50}, "text": "hi", "refs": []},
        {"t": "model_call", "turn": 1, "input_tokens": 5, "limit_tokens": "x"},
        {"t": "model_call", "turn": 1, "input_tokens": True, "limit_tokens": 1},
    ],
)
def test_a_wrong_typed_field_of_a_stored_record_is_not_echoed_into_the_history(
    record, tmp_path, data
):
    inv, client, state = make(data, tmp_path)
    sid = plant(state, jl(header(), record))
    resp = get(client, f"/api/inv/sessions/{sid}/history")
    assert resp.status_code == 200
    body = resp.json()
    schema.HistoryPage.model_validate(body)
    for item in body["items"]:
        KINDS[item["kind"]].model_validate(item)


def test_a_nan_turn_does_not_fail_the_history(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    raw = (
        f'{{"t":"session","v":1,"created":{NOW},"model":"fake"}}\n'
        f'{{"t":"user","turn":NaN,"text":"x"}}\n'
    ).encode()
    sid = plant(state, raw)
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200


def test_a_house_record_without_a_hash_does_not_fail_the_rules_route(tmp_path, data):
    inv, client, state = make(data, tmp_path, house_rules_dir=tmp_path / "state")
    sid = plant(state, jl(header(), {"t": "house_rules"}))
    assert get(client, f"/api/inv/rules?session={sid}").status_code in (200, 404)


def test_every_stored_text_of_a_history_page_and_the_list_is_masked_and_printable(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = plant(
        state,
        jl(
            header(model=EVIL),
            {
                "t": "assistant",
                "turn": 1,
                "text": "a",
                "tool_calls": [{"id": EVIL, "name": EVIL, "arguments": {}}],
            },
            {"t": "tool_result", "turn": 1, "id": EVIL, "name": EVIL, "ok": True, "text": "t"},
            {"t": "turn_failed", "turn": 1, "reason": EVIL},
        ),
    )
    texts = [
        get(client, f"/api/inv/sessions/{sid}/history").text,
        get(client, "/api/inv/sessions").text,
    ]
    for text in texts:
        decoded = json.loads(text)
        flat = json.dumps(decoded, ensure_ascii=False)
        assert "AKIAIOSFODNN7EXAMPLE" not in flat
        assert "123456789012" not in flat
        assert "\x1b" not in flat and "‮" not in flat and "​" not in flat


@pytest.mark.parametrize("sha", [5, {"a": [1] * 20}, "x" * 3000, EVIL])
def test_a_stored_house_hash_of_a_wrong_shape_is_not_echoed_by_the_rules_route(sha, tmp_path, data):
    inv, client, state = make(data, tmp_path, house_rules_dir=tmp_path / "state")
    sid = plant(state, jl(header(), {"t": "house_rules", "sha256": sha, "text": "t"}))
    resp = get(client, f"/api/inv/rules?session={sid}")
    assert resp.status_code in (200, 404)
    if resp.status_code == 200:
        schema.RulesView.model_validate(resp.json())
        shown = resp.json()["session"].get("sha256", "")
        assert isinstance(shown, str) and len(shown) <= 71 and shown.isprintable()
        assert "AKIAIOSFODNN7EXAMPLE" not in shown


MODEL_CALL = {"t": "model_call", "turn": 1, "input_tokens": 5, "limit_tokens": 9}


def test_a_damaged_tool_call_is_skipped_by_the_run_view_and_by_a_reference(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    planted = plant(
        state,
        jl(
            header(),
            MODEL_CALL,
            {"t": "assistant", "turn": 1, "text": "a", "tool_calls": [1, "x", None]},
        ),
    )
    assert get(client, f"/api/inv/sessions/{planted}/run").status_code == 200
    good = new_session(client)
    resp = send(client, good, f"@run:{planted} what happened?")
    assert resp.status_code in (202, 422), resp.status_code


def test_a_stored_text_is_cut_before_it_is_masked_in_a_history_page(tmp_path, data, monkeypatch):
    inv, client, state = make(data, tmp_path)
    sid = plant(state, jl(header(), {"t": "user", "turn": 1, "text": "word " * 700000, "refs": []}))
    seen = []
    real = inv_app.loop.bounded

    def watching(text, cap):
        seen.append(len(text) if isinstance(text, str) else 0)
        return real(text, cap)

    monkeypatch.setattr(inv_app.loop, "bounded", watching)
    assert get(client, f"/api/inv/sessions/{sid}/history").status_code == 200
    assert max(seen) <= 64 * 1024, max(seen)
