"""Tests for the threat model rot guard (every named path, symbol and line must exist)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import check_threat_model  # noqa: E402

DOC = check_threat_model.DOC
CODE = "orchestration/check_e1_drafts.py"
TEST = "orchestration/test_check_e1_drafts.py"


def run(tmp_path, capsys, text):
    folder = tmp_path / Path(DOC).parent
    folder.mkdir(parents=True, exist_ok=True)
    (tmp_path / DOC).write_text(text, encoding="utf-8")
    code = check_threat_model.main([], root=tmp_path)
    return code, capsys.readouterr().out


def make_file(tmp_path, rel, text="x\n"):
    path = tmp_path / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def test_good_doc_passes(tmp_path, capsys):
    make_file(tmp_path, CODE, "import re\n\ndef has_bare_number(line):\n    return 1\n")
    make_file(tmp_path, TEST, "def test_clean_doc_passes():\n    pass\n")
    text = (
        f"The guard is `{CODE}` and its test is `{TEST}`.\n"
        f"The check is at `{CODE}:3`.\n"
        f"The test is `{TEST}::test_clean_doc_passes`.\n"
        f"The symbol is `{CODE}::has_bare_number`.\n"
        "The title is `Guard` in the code.\n"
    )
    code, out = run(tmp_path, capsys, text)
    assert code == 0
    assert "threat model: ok" in out


def test_missing_file_fails(tmp_path, capsys):
    code, out = run(tmp_path, capsys, f"See `{CODE}::has_bare_number`.\n")
    assert code == 1
    assert f"{DOC}:1:" in out
    assert f"file not found: {CODE}" in out


def test_missing_test_name_fails(tmp_path, capsys):
    make_file(tmp_path, TEST, "def test_other():\n    pass\n")
    code, out = run(tmp_path, capsys, f"See `{TEST}::test_missing`.\n")
    assert code == 1
    assert f"{DOC}:1:" in out
    assert "def test_missing" in out


def test_symbol_substring_that_is_found_passes(tmp_path, capsys):
    make_file(tmp_path, CODE, "class Guard:\n    pass\n")
    code, _ = run(tmp_path, capsys, f"The class is `{CODE}::Guard`.\n")
    assert code == 0


def test_symbol_substring_that_is_missing_fails(tmp_path, capsys):
    make_file(tmp_path, CODE, "class Other:\n    pass\n")
    code, out = run(tmp_path, capsys, f"The class is `{CODE}::Guard`.\n")
    assert code == 1
    assert "text not found" in out


def test_line_past_end_fails(tmp_path, capsys):
    make_file(tmp_path, CODE, "one\ntwo\n")
    code, out = run(tmp_path, capsys, f"Line `{CODE}:3` is named.\n")
    assert code == 1
    assert f"{DOC}:1:" in out
    assert "line 3 past end" in out


def test_line_in_range_passes(tmp_path, capsys):
    make_file(tmp_path, CODE, "one\ntwo\n")
    code, _ = run(tmp_path, capsys, f"Line `{CODE}:2` is named.\n")
    assert code == 0


def test_plain_path_that_does_not_exist_fails(tmp_path, capsys):
    code, out = run(tmp_path, capsys, "The file `docs/security/missing.md` is named.\n")
    assert code == 1
    assert f"{DOC}:1:" in out
    assert "path not found: docs/security/missing.md" in out


def test_fenced_block_is_skipped(tmp_path, capsys):
    text = "```\nsee `docs/security/missing.md` and `orchestration/none.py:9`\n```\n"
    code, _ = run(tmp_path, capsys, text)
    assert code == 0


def test_absent_doc_is_a_skip(tmp_path, capsys):
    code = check_threat_model.main([], root=tmp_path)
    out = capsys.readouterr().out
    assert code == 0
    assert f"skip  {DOC}" in out


def test_bad_usage_returns_2(tmp_path, capsys):
    assert check_threat_model.main(["--bogus"], root=tmp_path) == 2
