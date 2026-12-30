"""Store (ADR 0039 D3): a read never sees a half-written record; an idle damaged file is refused.

Threads only, no server and no model. A writer appends records of about 5 KB, as a tool result
does, while readers call `records`. A healthy session must never read as damaged (None).
"""

import threading
import time

from cerberus_investigator import store

CAP = 16 * 1024 * 1024  # above the writer's total, so only a damaged read can answer None
RECORD_TEXT = "a" * 5000


def test_a_read_during_appends_never_sees_a_damaged_session(tmp_path):
    st = store.Store(tmp_path)
    sid = st.create("model-a", "0" * 64)
    done = threading.Event()
    bad = []
    reads = []
    writes = []

    def writer():
        deadline = time.monotonic() + 2
        try:
            for n in range(2000):  # at most about 10 MB, under CAP
                if time.monotonic() > deadline:
                    break
                st.append(sid, {"t": "tool_result", "id": str(n), "text": RECORD_TEXT})
                writes.append(1)
        finally:
            done.set()

    def reader():
        while not done.is_set():
            found = st.records(sid, CAP)
            if found is None:
                bad.append(1)
            reads.append(1)

    threads = [threading.Thread(target=writer)] + [
        threading.Thread(target=reader) for _ in range(4)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert not any(t.is_alive() for t in threads), "a thread did not finish"
    assert reads, "the readers never ran"
    assert len(writes) >= 100, "the writer was starved: the test did not overlap reads and writes"
    assert bad == [], f"{len(bad)} of {len(reads)} reads saw a damaged healthy session"


def test_an_idle_session_with_a_truncated_last_line_is_damaged(tmp_path):
    st = store.Store(tmp_path)
    sid = st.create("model-a", "0" * 64)
    with open(st.root / f"{sid}.jsonl", "ab") as handle:
        handle.write(b'{"t":"user","turn":1,"te')  # no newline: the last line is cut short
    assert st.records(sid) is None
    assert st.raw(sid) is not None  # the file is there; only its content is damaged
