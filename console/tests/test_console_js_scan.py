"""Static checks on console.js (plan 19.1b PR1). Its own list, apart from the landing page's.

No browser: these read the source text. The behaviour tests are in tests/js/console.test.js.
"""

import re

import pytest

from cerberus_landing import build

JS_PATH = build.PKG / "static" / "console.js"


def source() -> str:
    """console.js without comments, so the scan sees only code."""
    text = JS_PATH.read_text(encoding="utf-8")
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"(^|\s)//\s.*$", "", text, flags=re.MULTILINE)


FORBIDDEN = [
    r"\binnerHTML\b",
    r"\bouterHTML\b",
    r"\binsertAdjacentHTML\b",
    r"\bdocument\.write",
    r"\beval\s*\(",
    r"\bFunction\s*\(",
    r"\bset(Timeout|Interval)\s*\(\s*['\"`]",
    r"\bXMLHttpRequest\b",
    r"\bWebSocket\b",
    r"\bEventSource\b",
    r"\bsendBeacon\b",
    r"\bserviceWorker\b",
    r"\bimportScripts\b",
    r"\bimport\b",
    r"\bwindow\.open\b",
    r"\bsrcdoc\b",
    r"\bDOMParser\b",
    r"\bcreateContextualFragment\b",
    r"\bpostMessage\b",
    r"\bdocument\.cookie\b",
    r"\bsessionStorage\b",
    r"\bindexedDB\b",
    r"\.href\s*=(?!=)",
    r"\.src\s*=(?!=)",
    r"\.style\b",
    r"\bcssText\b",
    r"\.on[a-z]+\s*=(?!=)",
    r"https?:",
    r"\bmarked\b|\bmarkdown\b",
]


@pytest.mark.parametrize("pattern", FORBIDDEN)
def test_console_js_avoids_forbidden_apis(pattern):
    assert re.search(pattern, source()) is None


def test_the_scan_catches_what_it_should():
    for bad in (
        "el.innerHTML = x;",
        "a.href = u;",
        "img.src = u;",
        'setTimeout("x()", 1);',
        "import x from 'y';",
    ):
        assert any(re.search(p, bad) for p in FORBIDDEN), bad


def test_the_only_attributes_written_are_state_attributes():
    names = re.findall(r"\.setAttribute\s*\(\s*(\"[^\"]*\"|[^,]+),", source())
    allowed = {
        '"aria-current"',
        '"aria-expanded"',
        '"aria-selected"',
        '"tabindex"',
        '"data-open"',
        '"data-tab"',
        '"data-js"',
        '"data-theme"',
    }
    assert names and set(names) <= allowed, names
    for name in names:
        assert not re.search(r"href|src|style|on[a-z]", name.strip('"')), name


def test_nothing_is_created_but_with_the_el_helper():
    code = source()
    assert len(re.findall(r"\bcreateElement\b", code)) == 1
    assert "createElementNS" not in code and "createTextNode" not in code


def test_every_localstorage_use_is_inside_a_try_block():
    code = source()
    assert code.count("localStorage") == 2
    for name in ("readTheme", "saveTheme"):
        body = re.search(r"function " + name + r"\(.*?\n}\n", code, re.DOTALL).group()
        assert "try {" in body and "catch" in body and "localStorage" in body


def test_the_only_fetch_is_the_checked_data_name_on_this_site():
    code = source()
    assert re.findall(r"\bfetchFn\s*\(([^)]*)\)", code) == ['name, { credentials: "same-origin" }']
    assert len(re.findall(r"\bfetch\b", code)) == 1  # window.fetch handed to init
    assert re.search(r"DATA_NAME_RE = /\^explorer\\\.\[0-9a-f\]\{10\}\\\.json\$/;", code)
    assert "DATA_NAME_RE.test(name)" in code


def test_the_address_is_only_read_and_written_as_a_hash():
    code = source()
    for match in re.finditer(r"\blocation\b", code):
        assert code[match.end() :].startswith(".hash"), code[match.start() : match.end() + 12]
    assert "location.assign" not in code and "location.replace" not in code
    assert re.findall(r"\.location\.hash\s*=\s*([^;]+);", code) == [
        "CHAT_HASH",
        "CHAT_HASH",
        '"#/runs"',
    ]


def test_text_goes_in_with_textcontent_only():
    code = source()
    assert re.search(r"\.textContent\s*=", code)
    assert not re.search(
        r"\binnerText\b|\bappend\(|\bprepend\(|\binsertBefore\b|\breplaceWith\b", code
    )


def test_the_start_call_waits_for_a_document_and_node_can_load_the_file():
    code = source()
    assert re.search(r'if \(typeof document !== "undefined"\) \{\s*start\(\);\s*\}', code)
    assert re.search(r'if \(typeof module !== "undefined"\) \{\s*module\.exports', code)


def test_the_script_finds_only_ids_that_the_shell_has():
    from cerberus_landing import console_page

    ids = set(re.findall(r'\bid="([^"]+)"', console_page.PAGE.template))
    wanted = set(re.findall(r'get\("([a-z-]+)"\)', source()))
    assert wanted and wanted <= ids, wanted - ids
