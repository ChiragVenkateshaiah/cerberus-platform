"""Tests for the offline lineage extractor (10.2 L1). Synthetic fixtures only."""

import importlib.util
import json
import re
import sys
import time
import types
from datetime import UTC, datetime
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SAMPLES = sorted((ROOT / "lineage" / "render" / "sample").glob("*.json"))
FIXTURES = HERE / "fixtures"

sys.path.insert(0, str(HERE.parent))
import extract_events as ex  # noqa: E402

# The render samples hold a real account id; the fixtures hold a placeholder.
# Apply the same substitution (any 12-digit run) to the expected values.
_RUN = re.compile(r"(?<!\d)\d{12}(?!\d)")
PLACEHOLDER = "123456789012"
RAW = [_RUN.sub(PLACEHOLDER, p.read_text().strip()) for p in SAMPLES]
DOCS = [json.loads(r) for r in RAW]
CW = "2026-09-07T07:15:10.000Z [cerberus-dbt/dbt/0000000000000000] "


def _run(args, capsys):
    code = ex.main([str(a) for a in args])
    return code, capsys.readouterr().out


def _files(out):
    return sorted(p for p in Path(out).rglob("*") if p.is_file())


def test_fixtures_extract_all_four_unchanged_single_line(tmp_path, capsys):
    out = tmp_path / "out"
    code, text = _run([FIXTURES, "--out", out], capsys)
    assert code == 0
    assert "events: 4" in text and "skipped: 0" in text
    written = {p.read_bytes() for p in _files(out)}
    # Single-line events (spark, 2 dbt) are byte-identical to the source JSON.
    for i in (0, 1, 3):
        assert RAW[i].encode() in written
    # The pretty-printed one is re-serialised: sorted keys, compact, same content.
    canon = json.dumps(DOCS[2], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    assert canon.encode() in written


def _tree(*roots):
    return sorted(
        (str(p), p.stat().st_size) for r in roots for p in Path(r).rglob("*") if p.exists()
    )


def test_dry_run_writes_nothing(tmp_path, capsys, monkeypatch):
    work = tmp_path / "cwd"
    work.mkdir()
    monkeypatch.chdir(work)
    before = _tree(tmp_path, FIXTURES)
    code, text = _run([FIXTURES], capsys)
    assert code == 0 and "DRY RUN" in text
    assert _tree(tmp_path, FIXTURES) == before
    assert not list(work.iterdir())


def test_prefix_variants(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(
        f"INFO  OpenLineage: {RAW[0]}\n"
        f"2026-09-07 08:00:00,123 WARN x.y.Z - {RAW[1]}\n"
        f"[stream] {RAW[3]}\n"
    )
    code, text = _run([f], capsys)
    assert code == 0 and "events: 3" in text


def test_truncated_json_fails_closed(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(f"{CW}{RAW[0]}\n{CW}{RAW[1][:200]}\n")
    out = tmp_path / "out"
    code, text = _run([f, "--out", out], capsys)
    assert code == 1
    assert "skipped: 1" in text and "a.log:2:" in text
    assert not out.exists()


def test_skip_excerpt_is_truncated(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(RAW[1][:500] + "\n")
    _, text = _run([f], capsys)
    line = [ln for ln in text.splitlines() if "a.log:1:" in ln][0]
    assert len(line.split("a.log:1: ")[1]) <= 80


def test_missing_required_keys_is_skipped(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text('{"eventType":"START","job":{"name":"j"}}\n')
    code, text = _run([f], capsys)
    assert code == 1 and "skipped: 1" in text


def test_allow_skips_writes_the_good_events(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(f"{RAW[0]}\n{RAW[1][:200]}\n")
    out = tmp_path / "out"
    code, text = _run([f, "--out", out, "--allow-skips"], capsys)
    assert code == 0
    assert "skipped: 1" in text and len(_files(out)) == 1


def test_non_event_json_is_counted_not_an_error(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(f'{CW}{{"level":"info","msg":"hello"}}\n{RAW[0]}\n[1, 2]\n')
    code, text = _run([f], capsys)
    assert code == 0
    assert "not_event: 1" in text and "events: 1" in text


def test_duplicate_event_is_kept_once(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(f"{RAW[0]}\n{CW}{RAW[0]}\n")
    code, text = _run([f], capsys)
    assert code == 0
    assert "events: 1" in text and "duplicates: 1" in text


def test_empty_input_with_markers_exits_1(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text("OpenLineage client started\nno events here\n")
    code, text = _run([f], capsys)
    assert code == 1 and "events: 0" in text


def test_empty_input_without_markers_exits_0(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text("nothing to see\n")
    code, _ = _run([f], capsys)
    assert code == 0


def test_interleaved_lines_from_two_runs(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(f"{RAW[3]}\nnoise\n{RAW[0]}\n{RAW[1]}\n")
    out = tmp_path / "out"
    code, text = _run([f, "--out", out], capsys)
    assert code == 0 and len(_files(out)) == 3


def test_directory_input(tmp_path, capsys):
    d = tmp_path / "logs"
    (d / "sub").mkdir(parents=True)
    (d / "a.log").write_text(RAW[0] + "\n")
    (d / "sub" / "b.log").write_text(RAW[3] + "\n")
    code, text = _run([d], capsys)
    assert code == 0 and "files: 2" in text and "events: 2" in text


def test_pretty_block_with_bare_continuation_lines(tmp_path, capsys):
    f = tmp_path / "a.log"
    pretty = json.dumps(DOCS[0], indent=2)
    f.write_text(f"{CW}OpenLineage event:\n{pretty}\n")
    out = tmp_path / "out"
    code, text = _run([f, "--out", out], capsys)
    assert code == 0 and "events: 1" in text


def test_unterminated_block_is_malformed(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(CW + "{\n" + CW + '  "eventType": "START",\n')
    code, text = _run([f], capsys)
    assert code == 1 and "unterminated block" in text


def test_deterministic_output(tmp_path, capsys):
    a, b = tmp_path / "a", tmp_path / "b"
    _run([FIXTURES, "--out", a], capsys)
    _run([FIXTURES, "--out", b], capsys)
    fa, fb = _files(a), _files(b)
    assert [p.relative_to(a) for p in fa] == [p.relative_to(b) for p in fb]
    assert [p.read_bytes() for p in fa] == [p.read_bytes() for p in fb]


def test_received_date_flag_sets_the_partition(tmp_path, capsys):
    f = tmp_path / "a.log"
    f.write_text(RAW[0] + "\n")
    _, text = _run([f, "--received-date", "2030-01-02"], capsys)
    assert "received_date=2030-01-02/1893542400000-" in text


def test_no_wall_clock_dependence(tmp_path, capsys, monkeypatch):
    class Boom(datetime):
        @classmethod
        def now(cls, tz=None):
            raise AssertionError("wall clock read")

        @classmethod
        def utcnow(cls):
            raise AssertionError("wall clock read")

    monkeypatch.setattr(ex, "datetime", Boom)
    code, text = _run([FIXTURES], capsys)
    assert code == 0 and "events: 4" in text


def test_bad_path_exits_2(tmp_path, capsys):
    code, _ = _run([tmp_path / "missing.log"], capsys)
    assert code == 2


def test_bad_arguments_exit_2(tmp_path):
    with pytest.raises(SystemExit) as exc:
        ex.main([str(tmp_path), "--received-date", "not-a-date"])
    assert exc.value.code == 2
    with pytest.raises(SystemExit) as exc:
        ex.main([])
    assert exc.value.code == 2


def test_no_upload_code():
    src = (HERE.parent / "extract_events.py").read_text().lower()
    for banned in ("boto3", "upload", "s3", "put_object", "aws ", "urllib", "socket", "requests"):
        assert banned not in src, banned


def test_key_parity_with_collector_handler(monkeypatch):
    """Layout drift between the extractor and the collector fails here."""
    monkeypatch.setenv("LINEAGE_BUCKET", "test-bucket")
    stub = types.ModuleType("boto3")
    stub.client = lambda *a, **k: object()
    monkeypatch.setitem(sys.modules, "boto3", stub)
    spec = importlib.util.spec_from_file_location(
        "collector_handler", ROOT / "lineage" / "collector" / "handler.py"
    )
    handler = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(handler)
    now = datetime(2026, 9, 7, tzinfo=UTC)
    assert len(DOCS) == 4
    for doc in DOCS:
        assert ex.object_key(doc, now) == handler._object_key(doc, now)


def _with(tmp_path, text, name="a.log"):
    f = tmp_path / name
    f.write_bytes(text.encode("utf-8"))
    return f


def _event(run_id, event_type="START", job="j", **extra):
    doc = {
        "eventType": event_type,
        "eventTime": "2026-09-07T07:00:00.000Z",
        "job": {"namespace": "ns", "name": job},
        "run": {"runId": run_id},
    }
    doc.update(extra)
    return doc


def test_key_collision_fails_closed_and_writes_nothing(tmp_path, capsys):
    a = json.dumps(_event("0199aaaa-1"))
    b = json.dumps(_event("0199aaaa-2"))
    f = _with(tmp_path, f"{a}\n{b}\n")
    out = tmp_path / "out"
    for extra in ([], ["--allow-skips"]):
        code, text = _run([f, "--out", out, *extra], capsys)
        assert code == 1
        assert "error: key collision: (j, START, 0199aaaa-1) and (j, START, 0199aaaa-2)" in text
        assert "wrote" not in text
        assert not out.exists()


def test_distinct_keys_write_one_file_per_event(tmp_path, capsys):
    a = json.dumps(_event("0199aaaa-1"))
    b = json.dumps(_event("0199bbbb-2"))
    f = _with(tmp_path, f"{a}\n{b}\n")
    out = tmp_path / "out"
    code, text = _run([f, "--out", out], capsys)
    assert code == 0 and "events: 2" in text and "wrote 2 file(s)" in text
    assert len(_files(out)) == 2


def test_braces_and_escaped_quotes_inside_strings(tmp_path, capsys):
    tricky = 'a } { "quoted" \\ end }}'
    doc = _event("r-brace", facets={"note": tricky})
    out = tmp_path / "out"
    single = _with(tmp_path, f"INFO {json.dumps(doc)}\n", "single.log")
    code, text = _run([single, "--out", out], capsys)
    assert code == 0 and "events: 1" in text
    assert json.loads(_files(out)[0].read_bytes())["facets"]["note"] == tricky
    out2 = tmp_path / "out2"
    lines = json.dumps(doc, indent=2).split("\n")
    pretty = _with(tmp_path, "\n".join(CW + ln for ln in lines) + "\n", "p.log")
    code, text = _run([pretty, "--out", out2], capsys)
    assert code == 0 and "events: 1" in text
    assert json.loads(_files(out2)[0].read_bytes())["facets"]["note"] == tricky


def test_crlf_line_endings(tmp_path, capsys):
    pretty = json.dumps(_event("r-crlf", facets={"k": "v"}), indent=2)
    text = f"{RAW[0]}\n{pretty}\n".replace("\n", "\r\n")
    f = _with(tmp_path, text)
    out = tmp_path / "out"
    code, printed = _run([f, "--out", out], capsys)
    assert code == 0 and "events: 2" in printed and "skipped: 0" in printed
    assert RAW[0].encode() in {p.read_bytes() for p in _files(out)}


def test_block_over_the_cap_is_malformed_not_a_hang(tmp_path, capsys):
    body = '  "k": "' + "x" * 1000 + '",\n'
    f = _with(tmp_path, "{\n" + body * 1100)
    start = time.monotonic()
    code, text = _run([f], capsys)
    assert time.monotonic() - start < 30
    assert code == 1 and "unterminated block" in text


def test_large_valid_pretty_block_is_fast(tmp_path, capsys):
    doc = _event("r-big", facets={"blob": ["y" * 60] * 14000})
    pretty = json.dumps(doc, indent=2)
    assert 850_000 < len(pretty) < 1_040_000
    f = _with(tmp_path, pretty + "\n")
    start = time.monotonic()
    code, text = _run([f], capsys)
    assert time.monotonic() - start < 30
    assert code == 0 and "events: 1" in text


def test_directory_with_binary_file_and_symlink(tmp_path, capsys):
    d = tmp_path / "logs"
    d.mkdir()
    (d / "a.log").write_text(RAW[0] + "\n")
    (d / "blob.bin").write_bytes(bytes(range(256)) * 20 + b"\x00\xff\xfe")
    (d / "link.log").symlink_to(d / "a.log")
    code, text = _run([d], capsys)
    # The binary file is read as text and yields nothing; the symlink is skipped.
    assert code == 0
    assert "files: 2" in text and "symlinks_skipped: 1" in text and "events: 1" in text


def test_truncated_block_then_valid_event(tmp_path, capsys):
    f = _with(tmp_path, f'{CW}{{\n{CW}  "eventType": "START",\n{RAW[0]}\n')
    out = tmp_path / "out"
    code, text = _run([f, "--out", out], capsys)
    # Fails closed (exit 1, nothing written); the valid event is still counted.
    assert code == 1 and "unterminated block" in text and "events: 1" in text
    assert not out.exists()
    code, text = _run([f, "--out", out, "--allow-skips"], capsys)
    assert code == 0 and len(_files(out)) == 1


def test_earlier_brace_on_a_line_is_skipped_as_malformed(tmp_path, capsys):
    f = _with(tmp_path, f"x {{ y {RAW[0]}\n")
    code, text = _run([f], capsys)
    assert code == 1 and "skipped: 1" in text and "events: 0" in text
