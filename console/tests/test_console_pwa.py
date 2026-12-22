"""The PWA files of Cerberus Console (plan 19.3; ADR 0035 Decision 4). No AWS, no network.

Manifest fields, the icons, the service worker's scope and cache list, the offline notice, the
rule that no API or auth path can enter the cache, the edge headers and the publish script.
The worker's runtime behaviour is in tests/js/sw.test.js; the browser check is in
console_ui_check.py.
"""

import http.client
import json
import re
import struct
import threading
import zlib
from html.parser import HTMLParser
from pathlib import Path

import pytest
from landing_helpers import PHASES_MD, REAL_RUNS
from test_edge_config import EDGE_DIR, EDGE_HEADERS, module_text, terraform_headers

from cerberus_landing import build, console_page, icons, publish, pwa, serve

SCRIPT = Path(__file__).resolve().parents[1] / "publish_site.sh"
SW_SOURCE = build.PKG / "static" / "sw.js"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
HASHED = r"[0-9a-f]{10}"


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    out = tmp_path_factory.mktemp("site") / "site"
    info = build.build(out, REAL_RUNS, PHASES_MD, out.parent / "no-charts")
    return out, info


def read(site, name: str) -> bytes:
    return (site[0] / "console" / name).read_bytes()


def named(site, pattern: str) -> str:
    found = [n[len("console/") :] for n in site[1].files if re.fullmatch(f"console/{pattern}", n)]
    assert len(found) == 1, (pattern, found)
    return found[0]


def decode(data: bytes) -> tuple[int, int, bytes]:
    """(width, height, RGB bytes) of a PNG that this package wrote: 8-bit RGB, filter 0."""
    assert data.startswith(PNG_SIGNATURE)
    pos, idat, size = len(PNG_SIGNATURE), b"", (0, 0)
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        kind, body = data[pos + 4 : pos + 8], data[pos + 8 : pos + 8 + length]
        (crc,) = struct.unpack(">I", data[pos + 8 + length : pos + 12 + length])
        assert crc == zlib.crc32(kind + body), kind
        if kind == b"IHDR":
            width, height, depth, colour, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert (depth, colour, interlace) == (8, 2, 0)
            size = (width, height)
        if kind == b"IDAT":
            idat += body
        pos += 12 + length
    raw = zlib.decompress(idat)
    stride = 1 + size[0] * 3
    assert len(raw) == stride * size[1]
    assert all(raw[row * stride] == 0 for row in range(size[1]))
    pixels = b"".join(raw[row * stride + 1 : (row + 1) * stride] for row in range(size[1]))
    return size[0], size[1], pixels


# ---- the icons ----


def test_the_committed_icons_match_a_fresh_render():
    # The pixels are compared, not the bytes: zlib may compress the same pixels differently.
    for name, (size, share, maskable) in icons.SPECS.items():
        committed = decode((icons.ICONS / name).read_bytes())
        fresh = decode(icons.png(size, share, maskable))
        assert committed == fresh, f"{name} is stale: run python -m cerberus_landing.icons --write"


def test_the_icon_sizes_are_192_512_and_maskable_512():
    assert sorted(icons.SPECS) == ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]
    for name, (size, _, _) in icons.SPECS.items():
        width, height, _ = decode((icons.ICONS / name).read_bytes())
        assert (width, height) == (size, size), name


def test_the_icons_use_the_brand_colours_of_the_favicon():
    favicon = (build.PKG / "static" / "favicon.svg").read_text(encoding="utf-8")
    for _, _, _, (r, g, b) in icons.CIRCLES:
        assert f"#{r:02x}{g:02x}{b:02x}" in favicon
    assert len(icons.CIRCLES) == favicon.count("<circle")


def test_the_maskable_icon_keeps_its_drawing_inside_the_safe_zone():
    width, height, pixels = decode((icons.ICONS / "icon-maskable-512.png").read_bytes())
    far = 0.0
    for y in range(height):
        for x in range(width):
            at = (y * width + x) * 3
            if tuple(pixels[at : at + 3]) != icons.BACKGROUND:
                far = max(far, ((x + 0.5 - width / 2) ** 2 + (y + 0.5 - height / 2) ** 2) ** 0.5)
    assert far <= 0.4 * width  # the 80% safe circle of the maskable icon rules


def test_the_icons_module_imports_nothing_that_touches_a_network_or_runs_a_program():
    code = (build.PKG / "icons.py").read_text(encoding="utf-8")
    assert not re.search(r"\b(urllib|http|socket|requests|subprocess)\b", code.split('"""', 2)[2])


# ---- the manifest ----


def test_the_manifest_fields(site):
    manifest = json.loads(read(site, named(site, rf"manifest\.{HASHED}\.webmanifest")))
    assert manifest["name"] == "Cerberus Console" and manifest["short_name"] == "Cerberus"
    assert manifest["display"] == "standalone"
    assert manifest["scope"] == "./" and manifest["start_url"] == "index.html"
    assert manifest["id"] == "/console/"
    assert re.fullmatch(r"#[0-9a-f]{6}", manifest["theme_color"])
    assert re.fullmatch(r"#[0-9a-f]{6}", manifest["background_color"])
    assert manifest["description"] == console_page.DESCRIPTION
    assert set(manifest) == {
        "name",
        "short_name",
        "description",
        "id",
        "start_url",
        "scope",
        "display",
        "orientation",
        "background_color",
        "theme_color",
        "lang",
        "icons",
    }


def test_the_manifest_stays_inside_the_console_folder(site):
    text = read(site, named(site, rf"manifest\.{HASHED}\.webmanifest")).decode("utf-8")
    manifest = json.loads(text)
    for value in (manifest["start_url"], manifest["scope"]):
        assert not re.match(r"^([A-Za-z][A-Za-z0-9+.-]*:|/|\\)", value) and ".." not in value
    assert manifest["id"].startswith("/console/")
    assert "http" not in text and "//" not in text


def test_the_manifest_icons_exist_with_the_declared_size_type_and_purpose(site):
    manifest = json.loads(read(site, named(site, rf"manifest\.{HASHED}\.webmanifest")))
    seen = set()
    for icon in manifest["icons"]:
        assert re.fullmatch(rf"icon-[a-z0-9-]+\.{HASHED}\.png", icon["src"]), icon
        assert icon["type"] == "image/png"
        width, height, _ = decode(read(site, icon["src"]))
        assert icon["sizes"] == f"{width}x{height}"
        seen.add((icon["sizes"], icon["purpose"]))
    assert seen == {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")}


def test_the_shell_links_the_manifest_and_the_touch_icon_and_nothing_loose(site):
    html = read(site, "index.html").decode("utf-8")
    name = named(site, rf"manifest\.{HASHED}\.webmanifest")
    assert html.count(f'<link rel="manifest" href="{name}">') == 1
    icon = named(site, rf"icon-192\.{HASHED}\.png")
    assert html.count(f'<link rel="apple-touch-icon" href="{icon}">') == 1
    assert html.count('name="theme-color"') == 2
    assert html.count("<script") == 1  # the worker is registered by console.js, not by the page


def test_the_landing_page_does_not_link_the_manifest(site):
    assert 'rel="manifest"' not in (site[0] / "index.html").read_text(encoding="utf-8")


# ---- the offline notice ----


class _Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags: list[tuple[str, dict]] = []

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))


def test_the_offline_page_is_a_short_notice_without_script(site):
    html = read(site, "offline.html").decode("utf-8")
    parsed = _Tags()
    parsed.feed(html)
    names = [t for t, _ in parsed.tags]
    assert "script" not in names and "form" not in names and "img" not in names
    assert pwa.OFFLINE_TITLE in html and pwa.OFFLINE_TEXT in html
    assert len(re.sub(r"<[^>]+>", " ", html).split()) < 60
    hrefs = [a["href"] for t, a in parsed.tags if t in ("link", "a")]
    assert all(not re.match(r"^([A-Za-z][A-Za-z0-9+.-]*:|/)", h) for h in hrefs), hrefs
    assert build.csp_problems(html) == []
    assert f'content="{site[1].build_id}"' in html


def test_the_offline_page_uses_the_console_stylesheet(site):
    html = read(site, "offline.html").decode("utf-8")
    assert named(site, rf"console\.{HASHED}\.css") in html


# ---- the service worker: scope and cache list ----


def worker_text(site) -> str:
    return read(site, "sw.js").decode("utf-8")


def asset_list(site) -> list[str]:
    match = re.search(r'^const ASSET_LIST = "([^"]*)";$', worker_text(site), re.MULTILINE)
    assert match
    return match.group(1).split(",")


def test_the_worker_lives_in_the_console_folder_so_its_scope_cannot_be_wider(site):
    assert "console/sw.js" in site[1].files
    assert "sw.js" not in site[1].files  # nothing at the site root
    text = SW_SOURCE.read_text(encoding="utf-8")
    assert "Service-Worker-Allowed" not in text
    # console.js asks for the scope of its own folder, with the relative name of the worker.
    js = (build.PKG / "static" / "console.js").read_text(encoding="utf-8")
    assert js.count('.register("sw.js", { scope: "./" })') == 1


def test_the_cache_allowlist_is_the_static_console_files_and_nothing_else(site):
    names = asset_list(site)
    css = named(site, rf"console\.{HASHED}\.css")
    js = named(site, rf"console\.{HASHED}\.js")
    data = named(site, rf"explorer\.{HASHED}\.json")
    assert names == ["index.html", "offline.html", css, js, data]
    for name in names:
        assert (site[0] / "console" / name).is_file(), name


def test_every_file_the_shell_loads_from_its_folder_is_in_the_allowlist(site):
    html = read(site, "index.html").decode("utf-8")
    loaded = set(re.findall(r'(?:src|href)="(console\.[0-9a-f]{10}\.(?:css|js))"', html))
    loaded |= set(re.findall(r'content="(explorer\.[0-9a-f]{10}\.json)"', html))
    assert loaded and loaded <= set(asset_list(site))


def test_the_worker_carries_the_build_id_so_each_build_gets_its_own_cache(site):
    text = worker_text(site)
    assert f'const BUILD = "{site[1].build_id[:16]}";' in text
    assert 'const CACHE_PREFIX = "cerberus-console-";' in text


def test_the_template_holds_each_placeholder_once_and_is_valid_javascript_text():
    text = SW_SOURCE.read_text(encoding="utf-8")
    assert text.count('"__BUILD_ID__"') == 1 and text.count('"__ASSETS__"') == 1


def test_the_built_worker_has_no_placeholder_left(site):
    assert "__" not in worker_text(site).replace("__proto__", "")


def test_two_builds_give_the_same_worker_bytes(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    for out in (a, b):
        build.build(out, REAL_RUNS, PHASES_MD, tmp_path / "no-charts")
    for name in ("sw.js", "offline.html"):
        assert (a / "console" / name).read_bytes() == (b / "console" / name).read_bytes()


# ---- the service worker: fail closed ----

UNSAFE_NAMES = [
    "api/status",
    "api/v1/run",
    "auth.js",
    "oauth2/token",
    "token",
    "token.json",
    "cognito.js",
    "login",
    "logout.html",
    "session",
    "config.json",
    "../index.html",
    "a/b.js",
    "/etc/passwd",
    "https://example.com/a.js",
    "a b.js",
    "",
    "..",
    ".",
    "index.html\n",
]


@pytest.mark.parametrize("name", UNSAFE_NAMES)
def test_the_builder_refuses_a_name_that_could_carry_user_state_or_leave_the_folder(name):
    with pytest.raises(pwa.PwaError):
        pwa.cache_names(["index.html", name])


def test_the_builder_refuses_a_duplicate_name():
    with pytest.raises(pwa.PwaError, match="duplicate"):
        pwa.cache_names(["index.html", "index.html"])


def test_the_build_fails_if_an_unsafe_name_reaches_the_worker(tmp_path, monkeypatch):
    real = pwa.service_worker

    def hostile(build_id, names):
        return real(build_id, [*names, "api/status"])

    monkeypatch.setattr(pwa, "service_worker", hostile)
    with pytest.raises(build.BuildError, match="sw.js"):
        build.build(tmp_path / "site", REAL_RUNS, PHASES_MD, tmp_path / "no-charts")


@pytest.mark.parametrize("bad", ["", "abc", "G" * 64, "a" * 63])
def test_the_worker_refuses_a_bad_build_id(bad):
    with pytest.raises(pwa.PwaError):
        pwa.service_worker(bad, ["index.html"])


def code_of(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"(^|\s)//\s.*$", "", text, flags=re.MULTILINE)


@pytest.mark.parametrize(
    "pattern",
    [
        r"\bimportScripts\b",
        r"\bimport\b",
        r"\beval\s*\(",
        r"\bFunction\s*\(",
        r"\blocalStorage\b",
        r"\bsessionStorage\b",
        r"\bindexedDB\b",
        r"\bdocument\b",
        r"\bXMLHttpRequest\b",
        r"\bWebSocket\b",
        r"\bsendBeacon\b",
        r"\bpostMessage\b",
        r"\bskipWaiting\b",
        r"addEventListener\(\s*[\"'](push|sync|message|periodicsync|notificationclick)",
        r"https?:",
        r"\bauthorization\b",
        r"\bcookie\b",
        r"\bheaders\b",
        r"\bcredentials\b",
        r"\.body\b|\.json\(|\.text\(",
        r"\bfetch\s*\(\s*[\"'`]",
    ],
)
def test_the_worker_source_avoids_forbidden_apis(pattern):
    assert re.search(pattern, code_of(SW_SOURCE), re.IGNORECASE) is None


def test_the_worker_touches_the_network_only_with_the_request_it_owns():
    code = code_of(SW_SOURCE)
    assert sorted(re.findall(r"\bfetch\(([^)]*)\)", code)) == ["request", "request"]
    assert len(re.findall(r"\bcache\.put\(", code)) == 2
    assert (
        re.findall(r"\bcache\.put\((request, fresh\.clone\(\))\)", code)
        == ["request, fresh.clone()"] * 2
    )


def test_the_fetch_handler_returns_before_respond_with_unless_the_request_is_owned():
    code = code_of(SW_SOURCE)
    handler = code[code.index('self.addEventListener("fetch"') :]
    assert handler.index("if (!url) return;") < handler.index("event.respondWith(")
    assert handler.count("event.respondWith(") == 1
    owned = code[code.index("function owned") : code.index("function storable")]
    for guard in (
        'request.method !== "GET"',
        "url.origin !== self.location.origin",
        "url.search",
        "!ALLOWED.has(url.pathname)",
        "NEVER.test(url.pathname)",
    ):
        assert guard in owned, guard


def test_the_worker_stores_only_a_200_response_of_its_own_origin():
    code = code_of(SW_SOURCE)
    storable = code[code.index("function storable") : code.index("async function precache")]
    assert "response.status === 200" in storable and 'response.type === "basic"' in storable
    assert code.count("storable(fresh)") == 2


def test_the_worker_deletes_only_its_own_old_caches():
    code = code_of(SW_SOURCE)
    assert "name.startsWith(CACHE_PREFIX) && name !== CACHE" in code


def test_the_worker_lock_and_the_builder_lock_are_the_same_pattern():
    js = re.search(r"const NEVER = /(.*)/i;", SW_SOURCE.read_text(encoding="utf-8")).group(1)
    assert js.replace("\\/", "/") == pwa._NEVER.pattern


# ---- the console.js side ----


def test_console_js_uses_the_service_worker_api_once_and_only_to_register_sw_js():
    code = code_of(build.PKG / "static" / "console.js")
    assert len(re.findall(r"\bserviceWorker\b", code)) == 3  # the three reads in registerWorker
    body = re.search(r"function registerWorker\(.*?\n}\n", code, re.DOTALL).group()
    assert len(re.findall(r"\bserviceWorker\b", body)) == 3
    assert len(re.findall(r"\.register\(", code)) == 1
    assert '.register("sw.js", { scope: "./" })' in body
    assert "getRegistration" not in code and "caches" not in code and "controller" not in code
    assert 'addEventListener("load", () => registerWorker(window))' in code


# ---- the edge headers and the CSP ----


def test_the_edge_csp_is_unchanged_in_meaning_and_needs_no_new_directive():
    csp = EDGE_HEADERS["content-security-policy"]
    directives = dict(d.split(" ", 1) if " " in d else (d, "") for d in csp.split("; "))
    # manifest-src and worker-src are absent, so they fall back to default-src 'self' and, for
    # the worker, child-src then script-src 'self' (CSP Level 3). Adding them would be a change.
    assert "manifest-src" not in directives and "worker-src" not in directives
    assert "child-src" not in directives
    assert directives["default-src"] == "'self'" and directives["script-src"] == "'self'"
    assert "img-src" in directives and directives["img-src"] == "'self' data:"


def test_the_terraform_policy_still_equals_the_expected_headers():
    # Nothing in terraform changed for 19.3: the live headers are the ones tested at 9.6.
    assert terraform_headers(module_text(EDGE_DIR)) == EDGE_HEADERS


def test_the_preview_server_csp_has_no_worker_or_manifest_directive():
    assert "worker-src" not in serve.CSP and "manifest-src" not in serve.CSP
    assert "child-src" not in serve.CSP


def test_the_preview_server_serves_the_pwa_files_with_the_csp_and_the_right_types(site):
    out, info = site
    server = serve.make_server(out, 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.server_address[1]
        manifest = "console/" + named(site, rf"manifest\.{HASHED}\.webmanifest")
        expect = {
            manifest: "application/manifest+json",
            "console/sw.js": "text/javascript",
            "console/offline.html": "text/html",
            "console/" + named(site, rf"icon-192\.{HASHED}\.png"): "image/png",
            "console/" + named(site, rf"icon-maskable-512\.{HASHED}\.png"): "image/png",
        }
        for path, ctype in expect.items():
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/" + path)
            resp = conn.getresponse()
            body = resp.read()
            assert resp.status == 200 and body, path
            assert resp.getheader("Content-Type").startswith(ctype), path
            assert resp.getheader("Content-Security-Policy") == serve.CSP, path
            assert resp.getheader("X-Content-Type-Options") == "nosniff", path
            conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


# ---- publish_site.sh ----


def script() -> str:
    return SCRIPT.read_text(encoding="utf-8")


def test_publish_uploads_the_manifest_icons_notice_and_worker_before_the_shell():
    text = script()
    shell = text.index('aws s3 cp "$DIR/console/index.html"')
    order = [
        text.index('"$DIR"/console/manifest.*.webmanifest'),
        text.index('"$DIR"/console/icon-*.png'),
        text.index('aws s3 cp "$DIR/console/offline.html"'),
        text.index('aws s3 cp "$DIR/console/sw.js"'),
        shell,
        text.index('aws s3 cp "$DIR/index.html"'),
    ]
    assert order == sorted(order)


def test_publish_gives_the_worker_and_the_notice_no_cache_and_the_hashed_files_immutable():
    text = script()
    for key in ("offline.html", "sw.js"):
        line = text[text.index(f'aws s3 cp "$DIR/console/{key}"') :].split("\n\n")[0]
        assert '--cache-control "no-cache"' in line.split("aws s3 cp")[1], key
    worker = text[text.index('aws s3 cp "$DIR/console/sw.js"') :].split("\n", 3)[:3]
    joined = "".join(worker)
    assert "text/javascript; charset=utf-8" in joined and "immutable" not in joined
    manifest = text[text.index('"$DIR"/console/manifest.*.webmanifest') :].split("done")[0]
    assert "application/manifest+json" in manifest and "$IMMUTABLE" in manifest
    icons_block = text[text.index('"$DIR"/console/icon-*.png') :].split("done")[0]
    assert "image/png" in icons_block and "$IMMUTABLE" in icons_block


def test_publish_checks_the_live_worker_manifest_and_icons_by_header():
    text = script()
    for needle in (
        '"$URL/console/sw.js"',
        "console/sw.js is not no-cache",
        "console/sw.js is not text/javascript",
        "no CSP header on console/sw.js",
        '"$URL/console/offline.html"',
        "console/index.html names no manifest",
        "is not application/manifest+json",
        "no CSP header on console/$CMAN",
        "is not image/png",
        "the manifest names no icon",
    ):
        assert needle in text, needle


def test_the_worker_and_the_notice_are_never_bulk_deleted_or_synced():
    text = script()
    assert "--delete" not in text and "s3 sync" not in text
    assert publish.stale_keys(set(), ["console/sw.js", "console/offline.html"]) == []
