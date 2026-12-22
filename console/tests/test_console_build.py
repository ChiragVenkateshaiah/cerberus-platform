"""Build, publish and serve rules for the Cerberus Console page (plan 19.1b PR1). No AWS."""

import http.client
import re
import shutil
import threading
from pathlib import Path

import pytest
from landing_helpers import PHASES_MD, REAL_RUNS, tree

from cerberus_landing import build, publish, serve
from cerberus_landing.__main__ import REPO

SCRIPT = Path(__file__).resolve().parents[1] / "publish_site.sh"
VERIFY = REPO / "orchestration" / "verify.sh"
EXPLORER = REPO / "observability" / "showcase" / "explorer.json"
HASHED = re.compile(r"console/(console\.[0-9a-f]{10}\.(css|js)|explorer\.[0-9a-f]{10}\.json)")


def _built(out: Path, **kwargs):
    return build.build(out, REAL_RUNS, PHASES_MD, out.parent / "no-charts", **kwargs)


@pytest.fixture
def pkg(tmp_path, monkeypatch):
    copy = tmp_path / "pkg"
    shutil.copytree(build.PKG, copy, ignore=shutil.ignore_patterns("__pycache__"))
    monkeypatch.setattr(build, "PKG", copy)
    return copy


# ---- the build ----


PWA_FILES = {"console/index.html", "console/offline.html", "console/sw.js"}
PWA_HASHED = re.compile(
    r"console/(manifest\.[0-9a-f]{10}\.webmanifest|icon-(192|512|maskable-512)\.[0-9a-f]{10}\.png)"
)


def test_the_build_writes_the_page_and_three_hashed_files(tmp_path):
    info = _built(tmp_path / "site")
    console = sorted(n for n in info.files if n.startswith("console/"))
    assert PWA_FILES <= set(console)  # the 19.3 files have their own tests: test_console_pwa.py
    rest = [n for n in console if n not in PWA_FILES and not PWA_HASHED.fullmatch(n)]
    assert len(rest) == 3 and all(HASHED.fullmatch(n) for n in rest)
    assert len(console) == 3 + len(PWA_FILES) + 4
    console = rest
    copy = next(n for n in console if n.endswith(".json"))
    assert (tmp_path / "site" / copy).read_bytes() == EXPLORER.read_bytes()
    for name, suffix in (("css", "console.css"), ("js", "console.js")):
        built = next(n for n in console if n.endswith("." + name))
        assert (tmp_path / "site" / built).read_bytes() == (
            build.PKG / "static" / suffix
        ).read_bytes()


def test_two_builds_are_byte_identical(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    info_a, info_b = _built(a), _built(b)
    assert tree(a) == tree(b)
    assert info_a.build_id == info_b.build_id


def test_the_console_page_carries_the_build_id_of_the_landing_page(tmp_path):
    info = _built(tmp_path / "site")
    for name in ("index.html", "console/index.html"):
        text = (tmp_path / "site" / name).read_text(encoding="utf-8")
        assert f'<meta name="cerberus-build" content="{info.build_id}">' in text


def test_the_landing_page_gains_one_relative_link_and_nothing_else_about_the_console(tmp_path):
    _built(tmp_path / "site")
    text = (tmp_path / "site" / "index.html").read_text(encoding="utf-8")
    assert text.count("console/index.html") == 1
    assert text.count('href="console/index.html"') == 1
    assert 'href="/console' not in text
    assert text.count("<script") == 1


@pytest.mark.parametrize(
    ("changed", "content"),
    [("console.css", "/* changed */\n"), ("console.js", "// changed\n")],
)
def test_the_build_id_and_the_name_change_with_console_css_and_js(tmp_path, pkg, changed, content):
    before = _built(tmp_path / "a")
    path = pkg / "static" / changed
    path.write_text(path.read_text(encoding="utf-8") + content, encoding="utf-8")
    after = _built(tmp_path / "b")
    assert before.build_id != after.build_id
    suffix = changed.rsplit(".", 1)[1]
    old, new = (
        next(n for n in i.files if n.startswith("console/console.") and n.endswith(suffix))
        for i in (before, after)
    )
    assert old != new
    page = (tmp_path / "b" / "console" / "index.html").read_text(encoding="utf-8")
    assert new.split("/")[1] in page and old.split("/")[1] not in page


def test_the_build_id_and_the_name_change_with_explorer_json(tmp_path):
    changed = tmp_path / "explorer.json"
    changed.write_bytes(
        EXPLORER.read_bytes().replace(
            b'"schema_version": 1', b'"schema_version": 1,\n  "note": "x"', 1
        )
    )
    before = _built(tmp_path / "a")
    after = _built(tmp_path / "b", explorer_file=changed)
    assert before.build_id != after.build_id
    old, new = (
        next(n for n in i.files if n.startswith("console/explorer.")) for i in (before, after)
    )
    assert old != new


def test_a_missing_explorer_file_is_a_build_error(tmp_path):
    with pytest.raises(build.BuildError, match="explorer.json"):
        _built(tmp_path / "site", explorer_file=tmp_path / "missing.json")


@pytest.mark.parametrize("body", ["not json", "[]", '{"schema_version": 2}', "{}"])
def test_a_bad_explorer_file_is_a_build_error(tmp_path, body):
    bad = tmp_path / "explorer.json"
    bad.write_text(body, encoding="utf-8")
    with pytest.raises(build.BuildError, match="explorer.json"):
        _built(tmp_path / "site", explorer_file=bad)


def test_the_default_explorer_file_is_the_committed_snapshot():
    assert build.EXPLORER == EXPLORER and EXPLORER.is_file()


def test_the_builder_refuses_a_shell_that_breaks_the_csp(tmp_path, monkeypatch):
    from cerberus_landing import console_page

    monkeypatch.setattr(
        console_page,
        "PAGE",
        console_page.Template(
            console_page.PAGE.template.replace("</head>", "<style></style></head>")
        ),
    )
    with pytest.raises(build.BuildError, match="console/index.html"):
        _built(tmp_path / "site")


# ---- the stale-key rule ----


def test_hashed_console_files_are_managed_and_the_page_is_not(tmp_path):
    info = _built(tmp_path / "site")
    keys = publish.local_keys(tmp_path / "site")
    assert "console/index.html" in keys
    for name in PWA_FILES:  # the page, the notice and the worker keep their names: never stale
        assert not publish.MANAGED.fullmatch(name), name
    for name in info.files:
        if HASHED.fullmatch(name) or PWA_HASHED.fullmatch(name):
            assert publish.MANAGED.fullmatch(name), name


def test_old_hashed_console_files_are_stale_and_current_ones_are_kept(tmp_path):
    _built(tmp_path / "site")
    local = publish.local_keys(tmp_path / "site")
    old = [
        "console/console.0000000000.css",
        "console/console.0000000000.js",
        "console/explorer.0000000000.json",
        "console/manifest.0000000000.webmanifest",
        "console/icon-192.0000000000.png",
        "console/icon-512.0000000000.png",
        "console/icon-maskable-512.0000000000.png",
    ]
    protected = [
        "console/sw.js",
        "console/offline.html",
        "index.html",
        "console/index.html",
        "healthz.txt",
        "live.json",
        "terminal/index.html",
    ]
    assert publish.stale_keys(local, old + protected + sorted(local)) == sorted(old)


@pytest.mark.parametrize(
    "key",
    [
        "console/index.html",
        "console/console.0000000000.css.map",
        "console/console.0000000000.jsx",
        "console/console.00000000000.js",
        "console/console.000000000.js",
        "console/console.ABCDEF0123.js",
        "console/explorer.0000000000.json.bak",
        "console/explorer.0000000000.js",
        "console/sub/console.0000000000.js",
        "console/sw.0000000000.js",
        "console/manifest.0000000000.json",
        "console/icon-192.0000000000.svg",
        "console/icon-96.0000000000.png",
        "console/icons/icon-192.0000000000.png",
        "x/console/console.0000000000.js",
        "console/../console/console.0000000000.js",
        "console.0000000000.js",
        "explorer.0000000000.json",
        "console/console.0000000000.css\n",
        "terminal/console.0000000000.js",
        "terminal/explorer.0000000000.json",
        "console/",
        "console",
    ],
)
def test_near_misses_and_other_keys_are_never_stale(key):
    assert publish.stale_keys(set(), [key]) == []


def test_terminal_keys_are_unaffected():
    keys = ["terminal/index.html", "terminal/terminal.0123456789.js", "terminal/app.0000000000.css"]
    assert publish.stale_keys(set(), keys) == []


# ---- publish_site.sh and verify.sh (text checks; the script runs only in CI or by the owner) ----


def test_publish_uploads_console_assets_then_its_page_before_the_landing_page():
    text = SCRIPT.read_text(encoding="utf-8")
    page = text.index('"$DIR/console/index.html" "s3://$BUCKET/console/index.html"')
    landing = text.index('"$DIR/index.html" "s3://$BUCKET/index.html"')
    assets = [
        text.index(f'"$DIR"/console/{g}')
        for g in ("console.*.css", "console.*.js", "explorer.*.json")
    ]
    assert max(assets) < page < landing
    after_page = text[page : text.index("\n\n", page)]
    assert '--cache-control "no-cache"' in after_page and "text/html; charset=utf-8" in after_page


def test_publish_sets_the_right_types_and_cache_headers_for_console_files():
    text = SCRIPT.read_text(encoding="utf-8")
    assert 'application/json; charset=utf-8" --cache-control "$IMMUTABLE"' in text
    for glob, ctype in (
        ("console.*.css", "text/css; charset=utf-8"),
        ("console.*.js", "text/javascript; charset=utf-8"),
    ):
        block = text[text.index(f'"$DIR"/console/{glob}') :]
        block = block[: block.index("done")]
        assert ctype in block and "$IMMUTABLE" in block


def test_publish_checks_the_live_console_page_and_its_files():
    text = SCRIPT.read_text(encoding="utf-8")
    assert '"$URL/console/index.html"' in text
    for name in ("$CCSS", "$CJS", "$CJSON"):
        assert f'"$URL/console/{name}"' in text
        assert f"console/{name} is not immutable" in text
    assert "is not text/css" in text and "is not application/json" in text
    assert "the live console page is not build" in text


def test_publish_never_gets_a_bulk_delete_or_a_sync():
    text = SCRIPT.read_text(encoding="utf-8")
    assert "--delete" not in text and "s3 sync" not in text


def test_verify_checks_the_console_script_syntax():
    assert "node --check console/cerberus_landing/static/console.js" in VERIFY.read_text(
        encoding="utf-8"
    )


# ---- the preview server ----


def test_the_preview_server_sends_the_csp_with_the_console_page(tmp_path):
    out = tmp_path / "site"
    info = _built(out)
    server = serve.make_server(out, 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.server_address[1]
        paths = ["/console/index.html"] + [
            "/" + n for n in info.files if n.startswith("console/console.")
        ]
        for path in paths:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", path)
            resp = conn.getresponse()
            body = resp.read()
            assert resp.status == 200 and body, path
            assert resp.getheader("Content-Security-Policy") == serve.CSP, path
            assert resp.getheader("X-Content-Type-Options") == "nosniff"
            conn.close()
        jsons = [n for n in info.files if n.endswith(".json")]
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/" + jsons[0])
        resp = conn.getresponse()
        resp.read()
        assert resp.getheader("Content-Type").startswith("application/json")
        conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
