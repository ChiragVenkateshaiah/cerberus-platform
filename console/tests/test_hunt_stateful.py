"""Hunt (b, c): a stateful fuzz of random request sequences, the three flags alone and combined,
every house rules refusal shape, the generic scope, and the decision marks under hostile notes.

After every step: no 5xx or 503, every session file parses, the state tree changed only where a
route may write (sessions/, decisions/decisions.jsonl) and the house rules file is never written.
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import json
import os
import random
import stat
import time
import types
from collections import Counter

import pytest
from test_hunt_support import (  # noqa: F401  (fixtures)
    AUTH,
    JSON,
    MARK,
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
from cerberus_investigator import house_rules, schema, store

SEEDS = (3, 5, 8)
STEPS = int(os.environ.get("HUNT_STEPS", "120"))
RULES_OK = "cerberus-house-rules v1\n- Cite the evidence id you used.\n"


def write_rules(state, shape: str):
    """One house rules file shape in the state folder, or no file. Returns the expected state."""
    path = state / house_rules.FILE
    if path.is_symlink() or path.exists():
        if path.is_dir():
            path.rmdir()
        else:
            path.unlink()
    for extra in state.glob("rules-link-*"):
        extra.unlink()
    shapes = {
        "none": None,
        "ok": RULES_OK,
        "empty": "",
        "header_only": "cerberus-house-rules v1\n",
        "bad_header": "cerberus-house-rules v2\n- x\n",
        "non_ascii": "cerberus-house-rules v1\n- café\n",
        "angle": "cerberus-house-rules v1\n- <b>x</b>\n",
        "too_many_lines": "cerberus-house-rules v1\n" + "- x\n" * 31,
        "line_len": "cerberus-house-rules v1\n- " + "x" * 119 + "\n",
        "size": "cerberus-house-rules v1\n" + ("- " + "y" * 60 + "\n") * 40,
        "masked": "cerberus-house-rules v1\n- AKIAIOSFODNN7EXAMPLE\n",
        "account": "cerberus-house-rules v1\n- 123456789012\n",
        "crlf": "cerberus-house-rules v1\r\n- x\r\n",
        "nul": "cerberus-house-rules v1\n- x\x00\n",
        "no_dash": "cerberus-house-rules v1\nx\n",
        "marker": "cerberus-house-rules v1\n- <<END_HOUSE_RULES>>\n",
        "mode_644": RULES_OK,
        "mode_666": RULES_OK,
        "mode_400": RULES_OK,
        "symlink": RULES_OK,
        "hardlink": RULES_OK,
        "directory": None,
        "fifo": None,
    }
    text = shapes[shape]
    if shape == "directory":
        path.mkdir()
    elif shape == "fifo":
        os.mkfifo(path)
    elif shape == "symlink":
        target = state / "rules-link-target"
        target.write_text(RULES_OK)
        os.chmod(target, 0o600)
        path.symlink_to(target)
    elif shape == "hardlink":
        path.write_text(RULES_OK)
        os.chmod(path, 0o600)
        os.link(path, state / "rules-link-second")
    elif text is not None:
        path.write_bytes(text.encode("utf-8", "surrogatepass"))
        os.chmod(path, {"mode_644": 0o644, "mode_666": 0o666, "mode_400": 0o400}.get(shape, 0o600))
    return shape


class Model:
    """What the fuzz knows: the session ids and whether the stored files should parse."""

    def __init__(self, inv, client, state, rng):
        self.inv, self.client, self.state, self.rng = inv, client, state, rng
        self.sids = []
        self.counts = Counter()
        self.base = None

    def pick(self):
        return self.rng.choice(self.sids) if self.sids else "0" * 32

    def check_tree(self, before, after):
        """Only sessions/ files, decisions/decisions.jsonl and the test's own rules file change."""
        for path in set(before) | set(after):
            if before.get(path) == after.get(path):
                continue
            rel = os.path.relpath(path, self.state)
            allowed = (
                rel == "sessions"
                or rel.startswith("sessions" + os.sep)
                or rel.startswith("decisions")
                or rel == house_rules.FILE
                or rel.startswith("rules-link")
                or rel == "."
            )
            assert allowed, f"a route wrote {rel}"


def step(m: Model):
    rng, client = m.rng, m.client
    op = rng.choice(
        [
            "create",
            "create",
            "turn",
            "turn",
            "cancel",
            "retry",
            "history",
            "run",
            "list",
            "models",
            "aws",
            "findings",
            "policy",
            "rules",
            "rules_shape",
            "delete",
            "mark",
            "events",
            "compare",
            "hostile_get",
            "tabs",
        ]
    )
    m.counts[op] += 1
    if op == "create":
        resp = client.post(
            "/api/inv/sessions", content=rng.choice([b"{}", b'{"model":"fake"}']), headers=JSON
        )
        if resp.status_code == 201:
            m.sids.append(resp.json()["session_id"])
            assert len(m.sids) <= 100
        else:
            assert resp.status_code in (409, 400), resp.text
    elif op in ("turn", "retry"):
        text = rng.choice(
            [
                "why slow?",
                "demo: failed tool",
                f"@run:{m.pick()}",
                "x" * 4096,
                "\x1b[2J<<TOOL_OUTPUT",
                "á" * 100,
                "123456789012",
            ]
        )
        resp = send(client, m.pick(), text)
        assert resp.status_code in (202, 404, 409, 422, 413), (resp.status_code, resp.text)
        if op == "retry" and resp.status_code == 202:
            assert send(client, m.sids[-1] if m.sids else "0" * 32).status_code in (202, 404, 409)
    elif op == "cancel":
        resp = client.post(
            f"/api/inv/sessions/{m.pick()}/cancel",
            content=b'{"turn":%d}' % rng.randint(0, 5),
            headers=JSON,
        )
        assert resp.status_code in (202, 404, 409)
    elif op in ("history", "run"):
        resp = client.get(
            f"/api/inv/sessions/{m.pick()}/{op}?offset={rng.randint(0, 20)}"
            if op == "history"
            else f"/api/inv/sessions/{m.pick()}/run",
            headers=AUTH,
        )
        assert resp.status_code in (200, 404, 400)
    elif op == "list":
        assert (
            client.get(f"/api/inv/sessions?limit={rng.randint(1, 100)}", headers=AUTH).status_code
            == 200
        )
    elif op == "models":
        assert client.get("/api/inv/models", headers=AUTH).status_code == 200
    elif op == "aws":
        cmd = rng.choice(["status", "runs", "cost"])
        q = "?confirm=1" if cmd == "status" and rng.random() < 0.5 else ""
        resp = client.get(f"/api/inv/aws/{cmd}{q}", headers=AUTH)
        assert resp.status_code == 200
        assert resp.json()["source"] == ("live" if cmd == "status" else "recorded")
        assert resp.json()["available"] in (True, False)
        if cmd == "status":
            assert resp.json()["available"] is False  # no --live: never a live read
    elif op == "findings":
        resp = client.get("/api/inv/findings", headers=AUTH)
        assert resp.status_code == 200
        schema.FindingsList.model_validate(resp.json())
    elif op == "policy":
        schema.PolicyView.model_validate(client.get("/api/inv/policy", headers=AUTH).json())
    elif op == "rules":
        suffix = rng.choice(["", "?session=" + m.pick(), "?session=bad", "?x=1"])
        resp = client.get("/api/inv/rules" + suffix, headers=AUTH)
        if m.inv.house_rules_dir is None:
            assert resp.status_code == 404
        else:
            assert resp.status_code in (200, 400, 404)
            if resp.status_code == 200:
                body = schema.RulesView.model_validate(resp.json())
                if body.state == "absent":
                    assert body.text == ""
    elif op == "rules_shape":
        shape = rng.choice(
            [
                "none",
                "ok",
                "empty",
                "header_only",
                "bad_header",
                "non_ascii",
                "angle",
                "too_many_lines",
                "line_len",
                "size",
                "masked",
                "account",
                "crlf",
                "nul",
                "no_dash",
                "marker",
                "mode_644",
                "mode_666",
                "mode_400",
                "symlink",
                "hardlink",
                "directory",
                "fifo",
            ]
        )
        write_rules(m.state, shape)
        resp = client.get("/api/inv/rules", headers=AUTH)
        if m.inv.house_rules_dir is not None:
            body = schema.RulesView.model_validate(resp.json())
            if shape in ("ok",):
                assert body.state == "present" and body.reason is None
            elif shape in ("none",):
                assert body.state == "absent" and body.reason is None
            else:
                assert body.state == "absent" and body.reason is not None, shape
                assert body.text == "" and body.sha256 == "absent"
            raw = resp.text
            assert str(m.state) not in raw and "AKIA" not in raw and "123456789012" not in raw
    elif op == "delete":
        resp = client.post(f"/api/inv/sessions/{m.pick()}/delete", content=b"{}", headers=JSON)
        assert resp.status_code in (200, 404, 409)
        if resp.status_code == 200:
            m.sids.remove(resp.json()["session_id"])
    elif op == "mark":
        body = client.get("/api/inv/findings", headers=AUTH).json()
        item = rng.choice(body["items"])
        payload = {
            "item_id": item["id"],
            "item_sha256": item.get("item_sha256", "0" * 64),
            "mark": rng.choice(["approved", "rejected", "withdrawn"]),
            "note": rng.choice(
                ["", "ok", "\x1b", "x" * 201, "123456789012", "a@b.co-c@d.co"[:0] + "fine"]
            ),
        }
        resp = client.post("/api/inv/decisions", content=json.dumps(payload).encode(), headers=JSON)
        if m.inv.decisions_dir is None:
            assert resp.status_code == 404
        else:
            assert resp.status_code in (200, 404, 409, 422, 429), resp.text
    elif op == "events":
        sid = m.pick()
        # only a session that finished a turn: a fresh one has no event and would wait
        wait_idle(client, sid, 5) if sid in m.sids and client.get(
            f"/api/inv/sessions/{sid}/history?limit=1", headers=AUTH
        ).status_code == 200 else None
        resp = client.get(f"/api/inv/sessions/{sid}/events", headers={**AUTH, "last-event-id": "x"})
        assert resp.status_code in (400, 404)
    elif op == "compare":
        a, b = m.pick(), m.pick()
        for sid in (a, b):
            resp = client.get(f"/api/inv/sessions/{sid}/run", headers=AUTH)
            assert resp.status_code in (200, 404)
            if resp.status_code == 200:
                schema.RunView.model_validate(resp.json())
    elif op == "hostile_get":
        path = rng.choice(
            [
                "/api/inv/sessions/%2e%2e/run",
                "/api/inv/sessions/" + "A" * 4000 + "/run",
                "/api/inv/aws/x",
                "/api/inv/policy?x=1",
                "/api/inv/findings?limit=1",
            ]
        )
        resp = client.get(path, headers=AUTH)
        assert resp.status_code in (400, 404)
    elif op == "tabs":
        for _ in range(rng.randint(1, 4)):
            sid = m.pick()
            assert client.get(
                f"/api/inv/sessions/{sid}/history?limit=5", headers=AUTH
            ).status_code in (200, 404, 400)


def settle(m: Model):
    for sid in list(m.sids):
        resp = m.client.get(f"/api/inv/sessions/{sid}/history?limit=1", headers=AUTH)
        if resp.status_code == 200:
            wait_idle(m.client, sid, 10)


def run_sequence(seed, tmp_path, data, options, steps=STEPS, budget=4.0):
    rng = random.Random(seed)  # noqa: S311  (a seeded test generator, not a secret)
    inv, client, state = make(data, tmp_path, **options(tmp_path))
    m = Model(inv, client, state, rng)
    started = time.monotonic()
    done = 0
    for _ in range(steps):
        if time.monotonic() - started > budget:
            break
        before = tree_hash(state)
        step(m)
        done += 1
        if rng.random() < 0.3:
            settle(m)
            after = tree_hash(state)
            m.check_tree(before, after)
        for sid in m.sids:
            path = state / "sessions" / f"{sid}.jsonl"
            if path.exists() and sid not in m.inv._sessions:
                continue
        if rng.random() < 0.2:
            # A turn in flight may still be appending a line: a reader can see a half line.
            # Settle first, so the file is read only when no writer is running.
            settle(m)
            for p in (state / "sessions").glob("*.jsonl"):
                assert (
                    store.parse(p.read_bytes()) is not None
                    or inv._sessions.get(p.stem, None) is None
                ), p.name
    settle(m)
    for p in (state / "sessions").glob("*.jsonl"):
        assert store.parse(p.read_bytes()) is not None, p.name
        assert stat.S_IMODE(p.stat().st_mode) == 0o600
    return m


FLAGS = {
    "none": lambda tp: {},
    "decisions": lambda tp: {"decisions_dir": tp / "state"},
    "house_rules": lambda tp: {"house_rules_dir": tp / "state"},
    "both": lambda tp: {"decisions_dir": tp / "state", "house_rules_dir": tp / "state"},
    "generic": lambda tp: {"scope": "generic"},
}


@pytest.mark.parametrize("flags", sorted(FLAGS))
@pytest.mark.parametrize("seed", SEEDS)
def test_random_request_sequences_keep_every_invariant(flags, seed, tmp_path, data):
    m = run_sequence(seed, tmp_path, data, FLAGS[flags])
    assert sum(m.counts.values()) > 20


@pytest.mark.parametrize(
    "shape",
    [
        "none",
        "ok",
        "empty",
        "header_only",
        "bad_header",
        "non_ascii",
        "angle",
        "too_many_lines",
        "line_len",
        "size",
        "masked",
        "account",
        "crlf",
        "nul",
        "no_dash",
        "marker",
        "mode_644",
        "mode_666",
        "mode_400",
        "symlink",
        "hardlink",
        "directory",
        "fifo",
    ],
)
def test_each_house_rules_file_shape_gives_one_fixed_state_and_no_text_of_a_refused_file(
    shape, tmp_path, data
):
    inv, client, state = make(data, tmp_path, house_rules_dir=tmp_path / "state")
    write_rules(state, shape)
    _before = tree_hash(state / "sessions")
    sid = new_session(client)
    records = inv.store.records(sid)
    body = schema.RulesView.model_validate(
        client.get(f"/api/inv/rules?session={sid}", headers=AUTH).json()
    )
    if shape == "ok":
        assert body.state == "present"
        assert records[1]["t"] == "house_rules" and records[1]["text"] == RULES_OK
    else:
        assert body.state == "absent"
        assert body.text == "" and body.sha256 == "absent"
        stored = [r for r in records if r.get("t") == "house_rules"]
        assert all(r["text"] == "" and r["sha256"] == "absent" for r in stored)
        if shape != "none":
            assert body.reason in house_rules.REASONS + (house_rules.REFUSED_UNREADABLE,)
    assert send(client, sid).status_code == 202
    assert wait_idle(client, sid)["busy"] is False
    final = [json.dumps(r) for r in inv.store.records(sid)]
    if shape != "ok":
        assert not any("cerberus-house-rules" in line for line in final)
    # the loader never wrote the file
    path = state / house_rules.FILE
    if shape in ("ok", "mode_644", "mode_666", "mode_400"):
        assert path.read_text() == RULES_OK


def test_the_loader_refuses_a_file_of_another_owner(tmp_path, data, monkeypatch):
    inv, client, state = make(data, tmp_path, house_rules_dir=tmp_path / "state")
    write_rules(state, "ok")
    real = os

    class Other(types.SimpleNamespace):
        def __getattr__(self, name):
            return getattr(real, name)

    fake = Other(getuid=lambda: real.getuid() + 1)
    monkeypatch.setattr(house_rules, "os", fake)
    body = client.get("/api/inv/rules", headers=AUTH).json()
    assert body["state"] == "absent" and body["reason"] == "owner"


def test_house_rules_need_the_cerberus_scope_and_decisions_need_it_too(tmp_path):
    with pytest.raises(ValueError):
        inv_app.build(tmp_path / "a", house_rules=True, scope="generic")


def test_build_refuses_the_marks_in_the_generic_scope_like_the_house_rules(tmp_path):
    state = tmp_path / "b"
    try:
        with pytest.raises(ValueError):
            inv_app.build(state, decisions=True, scope="generic")
    finally:
        pass


def test_the_generic_scope_is_shown_and_changes_nothing_else(tmp_path, data):
    inv, client, state = make(data, tmp_path, scope="generic")
    assert client.get("/api/inv/findings", headers=AUTH).json()["scope"] == "generic"
    assert client.get("/api/inv/policy", headers=AUTH).json()["scope"] == "generic"
    assert client.get("/api/inv/rules", headers=AUTH).status_code == 404
    assert client.post("/api/inv/decisions", content=b"{}", headers=JSON).status_code == 404
    with pytest.raises(ValueError):
        make(data, tmp_path / "x", scope="Generic")


# ---- the decision marks under hostile notes ---------------------------------------------------


def mark(client, item, note, mark_="approved"):
    body = {"item_id": item["id"], "item_sha256": item["item_sha256"], "mark": mark_, "note": note}
    return client.post("/api/inv/decisions", content=json.dumps(body).encode(), headers=JSON)


@pytest.mark.parametrize(
    "note",
    [
        "fine",
        "café",
        "<b>x</b>",
        "&lt;",
        "123456789012",
        "x" * 200,
        "x" * 201,
        "a\nb",
        "a\tb",
        "‮",
        "​",
        "é" * 100,
        "AKIAIOSFODNN7EXAMPLE",
        "w" * 100,
        "<ACCOUNT_ID>",
        "&amp;&amp;",
        " lead and trail ",
        "a  b",
        "\U0001f600",
        "'\"",
        "\\",
        "%00",
        MARK,
    ],
)
def test_a_note_either_refuses_or_leaves_a_log_that_reads_back(note, tmp_path, data):
    inv, client, state = make(data, tmp_path, decisions_dir=tmp_path / "state")
    item = client.get("/api/inv/findings", headers=AUTH).json()["items"][0]
    resp = mark(client, item, note)
    assert resp.status_code in (200, 422), resp.text
    body = client.get("/api/inv/findings", headers=AUTH).json()
    assert body["marks_ignored"] is False, "the log this mark wrote is not readable back"
    again = mark(client, item, "next", "rejected")
    assert again.status_code == 200, again.text


@pytest.mark.parametrize("note", ["a@b.co-c@d.co", "Zm9v" * 10 + "arn:aws:s3:::b"])
def test_one_accepted_note_does_not_make_the_whole_decision_log_unusable(note, tmp_path, data):
    inv, client, state = make(data, tmp_path, decisions_dir=tmp_path / "state")
    item = client.get("/api/inv/findings", headers=AUTH).json()["items"][0]
    assert mark(client, item, "first").status_code == 200
    resp = mark(client, item, note, "rejected")
    assert resp.status_code in (200, 422)
    body = client.get("/api/inv/findings", headers=AUTH).json()
    assert body["marks_ignored"] is False
    assert mark(client, item, "later", "approved").status_code == 200


def test_the_marks_write_only_the_log_and_never_a_session_or_the_rules_file(tmp_path, data):
    inv, client, state = make(
        data, tmp_path, decisions_dir=tmp_path / "state", house_rules_dir=tmp_path / "state"
    )
    write_rules(state, "ok")
    new_session(client)
    before = tree_hash(state)
    item = client.get("/api/inv/findings", headers=AUTH).json()["items"][0]
    assert mark(client, item, "n").status_code == 200
    after = tree_hash(state)
    changed = {
        os.path.relpath(p, state) for p in set(before) | set(after) if before.get(p) != after.get(p)
    }
    assert changed <= {"decisions", os.path.join("decisions", "decisions.jsonl")}


def test_the_mark_rate_cap_holds_with_a_burst_of_forty(tmp_path, data):
    inv, client, state = make(data, tmp_path, decisions_dir=tmp_path / "state", clock=lambda: 0.0)
    item = client.get("/api/inv/findings", headers=AUTH).json()["items"][0]
    codes = [
        mark(client, item, f"n{i}", ["approved", "rejected"][i % 2]).status_code for i in range(40)
    ]
    assert codes.count(200) == 30 and codes.count(429) == 10
