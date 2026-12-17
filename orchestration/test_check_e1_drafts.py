"""Tests for the E1 draft number check (every number needs a source or a LIVE mark)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import check_e1_drafts  # noqa: E402

NAME = "eval-report.md"


def run(tmp_path, capsys, text, final=False):
    folder = tmp_path / check_e1_drafts.DRAFT_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / NAME).write_text(text, encoding="utf-8")
    argv = ["--final"] if final else []
    code = check_e1_drafts.main(argv, root=tmp_path)
    return code, capsys.readouterr().out


def make_file(tmp_path, rel):
    path = tmp_path / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x\n", encoding="utf-8")


def test_clean_doc_passes(tmp_path, capsys):
    text = "# Title\n\nThe report is short.\n"
    code, out = run(tmp_path, capsys, text)
    assert code == 0
    assert "e1 drafts: ok" in out


def test_bare_number_fails(tmp_path, capsys):
    code, out = run(tmp_path, capsys, "# Title\n\nWe ran 42 jobs.\n")
    assert code == 1
    assert f"{NAME}:3:" in out


def test_number_with_src_passes(tmp_path, capsys):
    make_file(tmp_path, "agents/README.md")
    text = "The bar is 100 percent (src: agents/README.md).\n"
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_number_with_live_placeholder_passes(tmp_path, capsys):
    text = "Cost is [[LIVE: 7 USD dev run cost, Cost Explorer]].\n"
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_generated_block_is_skipped(tmp_path, capsys):
    text = "<!-- BEGIN GENERATED -->\nCount is 99 jobs.\n<!-- END GENERATED -->\n"
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_final_fails_on_live_placeholder(tmp_path, capsys):
    text = "Cost is 7 USD [[LIVE: dev run cost, Cost Explorer]].\n"
    code, out = run(tmp_path, capsys, text, final=True)
    assert code == 1
    assert "--final" in out


def test_final_passes_without_placeholder(tmp_path, capsys):
    make_file(tmp_path, "docs/eval/report.md")
    code, _ = run(tmp_path, capsys, "The bar is met (src: docs/eval/report.md).\n", final=True)
    assert code == 0


def test_missing_file_is_skipped(tmp_path, capsys):
    code = check_e1_drafts.main([], root=tmp_path)
    out = capsys.readouterr().out
    assert code == 0
    assert out.count("skip  ") == len(check_e1_drafts.DRAFTS)


def test_stripped_items_do_not_trigger(tmp_path, capsys):
    text = (
        "Dated 2026-12-17 under ADR 0036, see PR #357.\n"
        "Phase 18 and task 18.10 and 21.19 are in scope.\n"
        "Region us-east-1 and version `v7` or `1.4.5` in code.\n"
    )
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_headings_fences_and_sources_are_skipped(tmp_path, capsys):
    text = "## Section 9\n\n```\nrun 12 steps\n```\n\n## Sources\n\n| 1 | docs/x.md |\n"
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_ok_marker_skips_line(tmp_path, capsys):
    code, _ = run(tmp_path, capsys, "A list item 3 <!-- ok -->\n")
    assert code == 0


def test_bad_usage_returns_2(tmp_path, capsys):
    assert check_e1_drafts.main(["--bogus"], root=tmp_path) == 2


def test_a_decimal_with_a_unit_is_not_a_task_id(tmp_path, capsys):
    # 18.10 is a task id; 3.3 points and 17.5 ms are numbers that need a source
    text = "The step 18.10 is open.\nThe score moved 3.3 points.\nLatency was 17.5 ms.\n"
    code, out = run(tmp_path, capsys, text)
    assert code == 1
    assert f"{NAME}:2" in out and f"{NAME}:3" in out
    assert f"{NAME}:1" not in out


def test_number_outside_live_placeholder_fails(tmp_path, capsys):
    code, out = run(tmp_path, capsys, "x [[LIVE: a, b]] 7\n")
    assert code == 1
    assert f"{NAME}:1:" in out


def test_number_inside_live_placeholder_passes(tmp_path, capsys):
    code, _ = run(tmp_path, capsys, "x [[LIVE: a, b 7]]\n")
    assert code == 0


def test_src_path_that_is_missing_fails(tmp_path, capsys):
    code, out = run(tmp_path, capsys, "The bar is met (src: docs/eval/missing.md).\n")
    assert code == 1
    assert f"{NAME}:1:" in out
    assert "docs/eval/missing.md" in out


def test_src_path_with_anchor_and_line_that_exists_passes(tmp_path, capsys):
    make_file(tmp_path, "docs/eval/report.md")
    text = (
        "The bar is met (src: docs/eval/report.md#results).\n"
        "The line is met (src: docs/eval/report.md:12).\n"
    )
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_src_path_with_anchor_or_line_that_is_missing_fails(tmp_path, capsys):
    text = "Met (src: docs/eval/missing.md#results).\nAlso met (src: docs/eval/missing.md:12).\n"
    code, out = run(tmp_path, capsys, text)
    assert code == 1
    assert f"{NAME}:1:" in out and f"{NAME}:2:" in out


def test_src_adr_and_phase_tokens_and_plain_names_are_not_paths(tmp_path, capsys):
    text = (
        "The rule is set (src: ADR 0032 Decision 8).\n"
        "The step is set (src: Phase 18, Makefile, rtr-residency help).\n"
    )
    code, _ = run(tmp_path, capsys, text)
    assert code == 0
