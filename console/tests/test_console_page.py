"""The Cerberus Console shell page and stylesheet (plan 19.1b PR1; ADR 0035, ADR 0024).

No browser: these read the built HTML and the CSS text. `make console-ui-check` is the
browser check. Regenerate the golden outline with
`UPDATE=1 pytest console/tests/test_console_page.py`.
"""

import html
import os
import re
from html.parser import HTMLParser
from pathlib import Path

import pytest
from landing_helpers import build_site, parse

from cerberus_landing import console_page
from cerberus_landing.build import PKG, csp_problems

GOLDEN = Path(__file__).resolve().parent / "fixtures" / "console_structure.txt"
CSS_PATH = PKG / "static" / "console.css"
JS_PATH = PKG / "static" / "console.js"
VOID = {"meta", "link", "br", "img", "input", "hr", "path", "circle"}
LABELS = (
    "Demo, synthetic data",
    "Public, read-only",
    "Illustrative values / synthetic",
    "Data is synthetic, the bank is (fictional)",
    "Replay of a frozen synthetic sample, no model call",
    "Chat is off in this version",
)


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("console-site") / "site"
    info, _ = build_site(out)
    return info, (out / "console" / "index.html").read_text(encoding="utf-8")


@pytest.fixture
def page(built):
    return built[1]


# ---- document basics ----


def test_document_basics(page):
    p = parse(page)
    assert p.named("html")[0]["lang"] == "en"
    viewports = [a for a in p.named("meta") if a.get("name") == "viewport"]
    assert "width=device-width" in viewports[0]["content"]
    assert [a["content"] for a in p.named("meta") if a.get("name") == "robots"] == ["noindex"]
    assert p.text["title"].strip() == "Cerberus Console"
    for landmark in ("header", "nav", "main", "aside"):
        assert len(p.named(landmark)) == 1, landmark
    skip = [a for a in p.named("a") if a.get("class") == "skip"]
    assert skip and skip[0]["href"] == "#main"
    assert any(a.get("id") == "main" for a in p.named("main"))
    assert p.named("noscript")


def test_one_h1_first_and_no_skipped_levels(page):
    p = parse(page)
    levels = [int(t[1]) for t, _ in p.tags if re.fullmatch(r"h[1-6]", t)]
    assert levels.count(1) == 1 and levels[0] == 1
    for prev, cur in zip(levels, levels[1:], strict=False):
        assert cur <= prev + 1, levels
    h1 = next(a for t, a in p.tags if t == "h1")
    assert h1["id"] == "view-title" and h1["tabindex"] == "-1"  # the router moves the focus here


def test_ids_are_unique_and_every_reference_resolves(page):
    p = parse(page)
    ids = [a["id"] for _, a in p.tags if "id" in a]
    assert len(ids) == len(set(ids))
    for _, a in p.tags:
        for key in ("aria-labelledby", "aria-controls"):
            if key in a:
                assert all(i in ids for i in a[key].split()), (key, a)


def test_the_build_id_and_the_data_name_are_in_meta_tags(built):
    info, page = built
    metas = {a["name"]: a["content"] for a in parse(page).named("meta") if "name" in a}
    assert metas["cerberus-build"] == info.build_id and len(info.build_id) == 64
    assert re.fullmatch(r"explorer\.[0-9a-f]{10}\.json", metas["cerberus-data"])
    assert f"console/{metas['cerberus-data']}" in info.files


def test_the_favicon_is_the_landing_pages_favicon(tmp_path):
    info, _ = build_site(tmp_path / "site")
    page = (tmp_path / "site" / "console" / "index.html").read_text(encoding="utf-8")
    icons = [a for a in parse(page).named("link") if a.get("rel") == "icon"]
    names = [n for n in info.files if re.fullmatch(r"favicon\.[0-9a-f]{10}\.svg", n)]
    assert len(names) == 1 and [a["href"] for a in icons] == [f"../{names[0]}"]


# ---- the fixed labels and the shell controls ----


@pytest.mark.parametrize("label", LABELS)
def test_each_fixed_label_is_in_the_shell_html(page, label):
    assert label in html.unescape(page)


def test_the_label_constants_are_the_approved_text():
    assert console_page.LABEL_DEMO == "Demo, synthetic data"
    assert console_page.LABEL_ILLUSTRATIVE == "Illustrative values / synthetic"
    assert console_page.LABEL_SYNTHETIC_BANK == "Data is synthetic, the bank is (fictional)"
    assert console_page.LABEL_REPLAY == "Replay of a frozen synthetic sample, no model call"
    assert console_page.LIMITS_LINE == "No model cost in this version. This is a replay."


def test_the_limits_card_has_one_honest_line_and_no_meter(page):
    section = re.search(
        r'<section class="card" aria-labelledby="h-limits">(.*?)</section>', page, re.S
    )
    body = section.group(1)
    assert body.count("<p>") == 1 and "No model cost in this version. This is a replay." in body
    assert "meter" not in body and "fill" not in body and not re.search(r"\$\d", body)


def test_the_evidence_card_starts_empty(page):
    assert "Select a citation in an answer to see the tool result behind it." in page


def test_the_selected_run_card_sits_before_evidence_and_starts_empty(page):
    section = re.search(
        r'<section class="card" aria-labelledby="h-run">(.*?)</section>', page, re.S
    )
    body = section.group(1)
    assert '<h2 id="h-run">Selected run</h2>' in body
    assert '<div id="run-facts"><p class="empty">' + console_page.RUN_FACTS_EMPTY in body
    assert page.index('id="h-run"') < page.index('id="h-evidence"')
    assert console_page.RUN_FACTS_EMPTY == "Select a run in the table to see its facts."
    assert '<div class="runs" id="runs-body"></div>' in page


def test_the_composer_is_disabled_and_there_is_no_form_or_install_button(page):
    p = parse(page)
    ask = next(a for a in p.named("textarea"))
    assert "disabled" in ask and ask["placeholder"] == "Chat is off in this version"
    send = next(a for a in p.named("button") if a.get("id") == "send")
    assert "disabled" in send
    assert not p.named("form") and not p.named("iframe") and not p.named("input")
    assert "install" not in page.lower()
    sugg = [a for t, a in p.tags if a.get("class") == "sugg"]
    assert len(sugg) == 2 and all(t == "li" for t, a in p.tags if a.get("class") == "sugg")


def test_view_buttons_have_aria_current_on_chat_only(page):
    p = parse(page)
    nav = {a["id"]: a for a in p.named("button") if a.get("id", "").startswith("nav-")}
    assert set(nav) == {"nav-chat", "nav-runs"}
    assert nav["nav-chat"]["aria-current"] == "page" and "aria-current" not in nav["nav-runs"]
    runs = next(a for t, a in p.tags if a.get("id") == "view-runs")
    assert "hidden" in runs


def test_every_button_has_a_type_and_a_name(page):
    p = parse(page)
    for b in p.named("button"):
        assert b["type"] == "button", b
    assert all(b.get("id") for b in p.named("button"))


def test_the_phone_menu_and_the_tab_row(page):
    p = parse(page)
    ids = {a["id"]: a for _, a in p.tags if "id" in a}
    menu = ids["menu"]
    assert menu["aria-expanded"] == "false" and menu["aria-controls"] == "sessions"
    tabs = [a for _, a in p.tags if a.get("role") == "tablist"]
    assert len(tabs) == 1 and tabs[0]["aria-label"]
    tab_buttons = [a for a in p.named("button") if a.get("role") == "tab"]
    assert [b["id"] for b in tab_buttons] == ["tab-chat", "tab-evidence"]
    assert [b["aria-selected"] for b in tab_buttons] == ["true", "false"]
    for b in tab_buttons:
        assert ids[b["aria-controls"]]["role"] == "tabpanel"


# ---- CSP and the link rules ----


def test_csp_problems_is_empty(page):
    assert csp_problems(page) == []


def test_an_independent_scan_finds_no_inline_code(page):
    scripts = re.findall(r"<script\b[^>]*>", page, flags=re.I)
    assert scripts == [
        s for s in scripts if re.fullmatch(r'<script src="console\.[0-9a-f]{10}\.js" defer>', s)
    ]
    assert len(scripts) == 1 and page.count("</script>") == 1
    assert not re.search(
        r"<style|style=|\son\w+=|javascript:|<form|<iframe|<img|srcdoc", page, re.I
    )
    assert not re.search(r"https?://|//[a-z]", page)
    assert "<base" not in page and "http-equiv" not in page


class _Refs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs: list[tuple[str, str, str]] = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("href", "src"):
                self.refs.append((tag, name, value or ""))


def test_every_asset_name_is_relative_and_hashed(page):
    refs = _Refs()
    refs.feed(page)
    seen = set()
    for tag, name, value in refs.refs:
        if value.startswith("#"):
            continue
        assert not re.match(r"[A-Za-z][A-Za-z0-9+.-]*:|//|/", value), value
        assert re.fullmatch(
            r"(\.\./favicon|console|explorer)\.[0-9a-f]{10}\.(svg|css|js)|"
            r"console\.[0-9a-f]{10}\.(css|js)|"
            r"manifest\.[0-9a-f]{10}\.webmanifest|icon-192\.[0-9a-f]{10}\.png",
            value,
        ), value
        seen.add((tag, name))
    assert seen == {("link", "href"), ("script", "src")}


def test_negative_fixtures_are_caught(page):
    script = re.search(r"<script[^>]*></script>", page).group()
    bad = {
        "second script": page.replace("</head>", script + "</head>"),
        "module script": page.replace("<script src", '<script type="module" src'),
        "inline script": page.replace("</head>", "<script>alert(1)</script></head>"),
        "inline style": page.replace("</head>", "<style>a{}</style></head>"),
        "style attribute": page.replace('<p class="empty">', '<p style="color:red">', 1),
        "event handler": page.replace("<button", '<button onclick="x()"', 1),
        "font link": page.replace(
            "</head>", '<link rel="stylesheet" href="https://fonts.example.test/x.css"></head>'
        ),
        "external script": page.replace('src="console.', 'src="https://evil.example.test/console.'),
        "form": page.replace("</body>", "<form></form></body>"),
        "iframe": page.replace("</body>", "<iframe></iframe></body>"),
        "javascript url": page.replace('href="#main"', 'href="javascript:alert(1)"'),
    }
    for name, markup in bad.items():
        assert csp_problems(markup), name


# ---- the golden outline ----


class _Outline(HTMLParser):
    KEEP = (
        "id",
        "role",
        "type",
        "disabled",
        "hidden",
        "aria-current",
        "aria-expanded",
        "aria-selected",
        "aria-controls",
        "aria-label",
        "aria-labelledby",
        "name",
        "placeholder",
        "lang",
        "tabindex",
        "data-tab",
        "data-open",
    )

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines: list[str] = []
        self.depth = 0

    def handle_starttag(self, tag, attrs):
        parts = [tag]
        for name, value in attrs:
            if name == "class":
                parts.append("." + ".".join((value or "").split()))
            elif name in self.KEEP:
                parts.append(name if value in (None, "") else f"{name}={value}")
            elif name == "content" and tag == "meta":
                parts.append("content=<value>")
            elif name in ("href", "src") and tag in ("link", "script"):
                parts.append(f"{name}=" + re.sub(r"[0-9a-f]{10}", "<hash>", value or ""))
        self.lines.append("  " * self.depth + " ".join(parts))
        if tag not in VOID:
            self.depth += 1

    def handle_endtag(self, tag):
        if tag not in VOID:
            self.depth -= 1

    def handle_data(self, data):
        text = " ".join(data.split())
        if text:
            self.lines.append("  " * self.depth + f'"{text}"')


def outline(markup: str) -> str:
    o = _Outline()
    o.feed(markup)
    return "\n".join(o.lines) + "\n"


def test_the_structure_matches_the_golden_outline(page):
    text = outline(page)
    if os.environ.get("UPDATE") == "1":
        GOLDEN.write_text(text, encoding="utf-8")
    assert text == GOLDEN.read_text(encoding="utf-8"), "run UPDATE=1 pytest to accept the change"


# ---- the stylesheet ----


def _css() -> str:
    return CSS_PATH.read_text(encoding="utf-8")


def _tokens(block: str) -> dict[str, str]:
    return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});", block))


def _blocks() -> tuple[dict, dict, dict]:
    css = _css()
    light = re.search(r"^:root \{(.*?)^\}", css, re.S | re.M).group(1)
    media = re.search(
        r'@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\)'
        r" \{(.*?)\n  \}\n\}",
        css,
        re.S,
    ).group(1)
    forced = re.search(r'^:root\[data-theme="dark"\] \{(.*?)^\}', css, re.S | re.M).group(1)
    return _tokens(light), _tokens(media), _tokens(forced)


def _luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    ch = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in ch]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _ratio(a: str, b: str) -> float:
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


TEXT_ON = {
    "fg": ("bg", "surface", "surface-2", "code", "accent-soft"),
    "muted": ("bg", "surface", "surface-2", "code"),
    "accent-ink": ("bg", "surface", "surface-2", "code", "accent-soft"),
    "good": ("bg", "surface"),
    "warn": ("bg", "surface"),
    "bad": ("bg", "surface"),
}


def test_the_two_dark_blocks_hold_the_same_tokens():
    light, media, forced = _blocks()
    assert media == forced
    assert set(media) == set(light)


def test_the_accent_family_and_the_neutrals():
    light, dark, _ = _blocks()
    assert light["accent"] == "#0b7a8a" and dark["accent"] == "#46c4d4"
    for palette in (light, dark):
        assert len({palette["accent"], palette["good"], palette["warn"], palette["bad"]}) == 4
    for name in (
        "bg",
        "surface-2",
        "fg",
        "muted",
    ):  # a slight blue hue: blue is the largest channel
        for palette in (light, dark):
            r, g, b = (int(palette[name][i : i + 2], 16) for i in (1, 3, 5))
            assert b >= g >= r or b >= r >= g, name


@pytest.mark.parametrize("mode", [0, 1], ids=["light", "dark"])
def test_every_text_pair_meets_4_5_to_1_in_both_themes(mode):
    palette = _blocks()[mode]
    for fg, backgrounds in TEXT_ON.items():
        for bg in backgrounds:
            assert _ratio(palette[fg], palette[bg]) >= 4.5, (fg, bg)
    assert _ratio(palette["accent-fg"], palette["accent"]) >= 4.5


def test_no_external_host_import_or_font_file_in_the_css():
    css = _css()
    assert "@import" not in css and "@font-face" not in css
    assert not re.search(r"url\(", css)
    assert not re.search(r"https?:|//[a-z]", css)
    assert "fonts.googleapis" not in css and "gstatic" not in css


def test_system_fonts_only():
    css = _css()
    assert '--font-body: system-ui, "Segoe UI", sans-serif;' in css
    assert "--font-mono: ui-monospace, Menlo, Consolas, monospace;" in css


def test_the_script_has_no_external_host_and_no_import():
    code = JS_PATH.read_text(encoding="utf-8")
    assert "http://" not in code and "https://" not in code
    assert not re.search(r"^\s*import\b|\bimport\s*\(|\bimport\s+\w", code, re.M)


def test_a_phone_layout_and_a_tablet_layout():
    css = _css()
    assert "@media (max-width: 600px)" in css and "@media (max-width: 1000px)" in css
    assert "grid-template-columns: 236px minmax(0, 1fr) 316px" in css
    assert re.search(r"@media \(prefers-reduced-motion: reduce\)", css)


def test_tap_targets_are_44_px_on_the_real_button_classes():
    css = _css()
    for selector in (r"\.btn", r"\.navbtn", r"\.sess", r"textarea"):
        rules = re.findall(r"(?m)^" + selector + r" \{([^}]*)\}", css)
        assert any("min-height: 44px" in r for r in rules), selector
    tab = re.search(r"\n  \.tab \{([^}]*)\}", css)
    assert tab and re.search(r"min-height: (4[4-9]|[5-9]\d)px", tab.group(1))


def test_hidden_wins_and_focus_is_visible():
    css = _css()
    assert re.search(r"^\[hidden\] \{\s*display: none !important;\s*\}", css, flags=re.M)
    assert ":focus-visible" in css and "outline: 2px solid" in css


def test_the_page_never_scrolls_sideways():
    css = _css()
    for selector in ("html", "body", ".app", ".main"):
        for rule in re.findall(r"(?m)^" + re.escape(selector) + r"[^{]*\{([^}]*)\}", css):
            assert not re.search(r"overflow(-x)?:\s*(scroll|auto)", rule), selector
    assert "overflow-wrap: anywhere" in css
    assert not re.search(r"(?<![-\w])width:\s*\d{4,}px", css)


def test_the_phone_menu_and_tabs_show_only_when_the_script_has_run():
    css = _css()
    assert ":root[data-js] .menu" in css and ":root[data-js] .tabs" in css
    assert re.search(r"\.menu \{\s*display: none;", css)
    assert re.search(r"\.tabs \{\s*display: none;", css)


def _rule(selector: str) -> str:
    found = re.findall(r"(?m)^" + re.escape(selector) + r" \{([^}]*)\}", _css())
    assert found, selector
    return "\n".join(found)


def test_the_run_explorer_targets_clip_and_scroll_inside_the_table_only():
    for selector in (".tabbtn", ".rowbtn"):
        assert "min-height: 44px" in _rule(selector), selector
    assert "min-width: 44px" in _rule(".rowbtn")
    clip = _rule(".clip")
    assert "text-overflow: ellipsis" in clip and "max-width: 26ch" in clip
    assert "overflow: hidden" in clip and "white-space: nowrap" in clip
    assert "overflow-x: auto" in _rule(".tablewrap")
    assert "overflow-x" not in _rule("body")
    assert "overflow-wrap: anywhere" in _rule(".runtitle")


def test_the_status_colours_use_existing_tokens_and_set_no_background():
    css = _css()
    for name in ("st-ok", "st-warn", "st-bad", "st-neutral"):
        assert re.search(
            r"(?m)^\." + name + r" \{\s*color: var\(--(good|warn|bad|muted)\);\s*\}", css
        )
    tokens = set(re.findall(r"--([a-z0-9-]+):", css))
    assert set(re.findall(r"var\(--([a-z0-9-]+)\)", css)) <= tokens
    assert not re.search(r"url\(|@import|style=", css)


# ---- the replay player (plan 19.1b PR3) ----


def test_one_polite_live_region_sits_in_the_shell_and_starts_empty(page):
    p = parse(page)
    lives = [a for _, a in p.tags if "aria-live" in a]
    assert len(lives) == 1
    live = lives[0]
    assert live["id"] == "replay-live" and live["aria-live"] == "polite"
    assert live["role"] == "status" and live["class"] == "sr"
    assert "replay-live" not in p.text  # no text at load: the script writes one sentence per item


def test_the_player_targets_are_44_px():
    assert "min-height: 44px" in _rule(".toolhead")
    assert "min-height: 44px" in _rule(".libbtn") and "min-width: 44px" in _rule(".libbtn")
    # A chip is also a .btn, which sets the 44 px height; .chip adds the width.
    assert "min-width: 44px" in _rule(".chip") and "min-height: 44px" in _rule(".btn")


def test_the_live_region_is_hidden_by_class_not_by_display_none():
    rule = _rule(".sr")
    assert "display" not in rule and "clip-path" in rule  # display: none would mute a screen reader


def test_the_unsupported_marker_is_not_colour_only():
    assert "dashed" in _rule(".unsupported")  # a border too, not colour alone
