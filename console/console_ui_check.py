"""Browser check of the Cerberus Console shell, run explorer and PWA files (plan 19.1b, 19.3).

Local only: not in CI or verify.

Run `make console-ui-check`. It serves the built site on 127.0.0.1 with the edge CSP, opens
/console/index.html in headless Chromium at 1280 and 390 px and checks that there is no
console error, no CSP violation, no sideways scroll, every visible button is at least 44 px,
the router moves the focus, the phone menu and tabs work, the run explorer shows its three
groups (17, 5 and 8 rows) with working selection, focus and keyboard use, and the theme
choice persists.
The PWA part (19.3) registers the service worker, checks that the page is controlled after a
reload, that the cache holds only the build's static files and no API path, that the manifest and
its icons load, and that the shell and the notice page show offline. It cannot test the install
prompt itself: that is a hand test on the owner's desktop and phone.
It makes no request to any other host. Playwright is imported inside main only.
"""

import argparse
import sys
import threading
from pathlib import Path

from cerberus_landing import serve

PAGE = "/console/index.html"
MIN_TARGET = 44
WIDTHS = (1280, 390)
WATCH_JS = """() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation',
    (e) => window.__csp.push(e.violatedDirective));
}"""
BUTTONS_JS = """() => [...document.querySelectorAll('button')].filter((b) => {
  const r = b.getBoundingClientRect();
  const s = getComputedStyle(b);
  return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.left >= 0;
}).map((b) => {
  const r = b.getBoundingClientRect();
  return [b.id || b.textContent, r.width, r.height];
})"""


def small_targets(page, tag: str) -> list[str]:
    return [
        f"{tag}: small target {name!r} {w:.0f}x{h:.0f}"
        for name, w, h in page.evaluate(BUTTONS_JS)
        if h < MIN_TARGET or w < MIN_TARGET
    ]


def check_runs(page, tag: str, width: int) -> list[str]:
    """The run explorer: groups, row counts, selection, focus, the E1 button and the keyboard."""
    problems: list[str] = []
    phone = width <= 600
    rows = ".runs-table tbody tr"

    def count(selector: str) -> int:
        return page.locator(selector).count()

    page.evaluate("location.hash = '#/runs'")
    page.wait_for_selector(".tabbtn")
    if count(".tabbtn") != 3:
        problems.append(f"{tag}: expected 3 group tabs, found {count('.tabbtn')}")
    if count(rows) != 17:
        problems.append(f"{tag}: scale shows {count(rows)} rows, expected 17")

    page.locator(".tabbtn").nth(1).click()
    page.wait_for_selector(".tabbtn[aria-current='page']:has-text('Launch Day')")
    if count(rows) != 5:
        problems.append(f"{tag}: launch shows {count(rows)} rows, expected 5")
    scroll_w, inner_w = page.evaluate("[document.documentElement.scrollWidth, innerWidth]")
    if scroll_w > inner_w:
        problems.append(f"{tag}: sideways page scroll on launch ({scroll_w} > {inner_w})")
    if (
        page.evaluate("document.activeElement.textContent")
        != page.locator(".tabbtn").nth(1).inner_text()
    ):
        problems.append(f"{tag}: the focus did not stay on the Launch Day tab")

    page.locator(".tabbtn").nth(0).click()
    page.wait_for_selector(".tabbtn[aria-current='page']:has-text('Scale runs')")
    first = page.locator(".rowbtn").first
    run_id = first.inner_text()
    first.click()
    page.wait_for_selector(f".rowbtn[aria-current='true']:has-text('{run_id}')", state="attached")
    if page.locator("#run-facts h3").inner_text() != run_id:
        problems.append(f"{tag}: the facts do not show the selected run")
    if phone:
        if page.locator("#app").get_attribute("data-tab") != "evidence":
            problems.append(f"{tag}: the evidence tab was not selected after a row click")
        if page.evaluate("document.activeElement.id") != "tab-evidence":
            problems.append(f"{tag}: the focus is lost after a row click on the phone")
        page.click("#tab-chat")
    else:
        same = page.evaluate(
            "document.activeElement.classList.contains('rowbtn')"
            " && document.activeElement.textContent"
        )
        if same != run_id:
            problems.append(f"{tag}: the focus is not on the selected row button")

    page.locator(".tabbtn").nth(2).click()
    page.wait_for_selector(".tabbtn[aria-current='page']:has-text('E1 replay')")
    if count(rows) != 8:
        problems.append(f"{tag}: e1 shows {count(rows)} rows, expected 8")
    page.locator(".rowbtn").first.click()
    page.wait_for_selector("#open-replay")
    if not page.locator("#open-replay").is_enabled():
        problems.append(f"{tag}: Open replay is not enabled")
    if phone:
        page.click("#tab-chat")

    # The keyboard: Tab reaches the group tabs and the row buttons; Enter selects a row.
    page.locator(".tabbtn").nth(0).click()
    page.wait_for_selector(".tabbtn[aria-current='page']:has-text('Scale runs')")
    page.locator(".tabbtn").nth(0).focus()
    reached = set()
    for _ in range(8):
        page.keyboard.press("Tab")
        reached.add(page.evaluate("document.activeElement.className"))
        if "rowbtn" in reached:
            break
    if not {"tabbtn", "rowbtn"} <= reached:
        problems.append(f"{tag}: Tab did not reach the group tabs and a row button ({reached})")
    else:
        target = page.evaluate("document.activeElement.textContent")
        page.keyboard.press("Enter")
        page.wait_for_selector(
            f".rowbtn[aria-current='true']:has-text('{target}')", state="attached"
        )
        if page.locator("#run-facts h3").inner_text() != target:
            problems.append(f"{tag}: Enter on a row button did not select it")
        if phone:
            page.click("#tab-chat")
    problems += small_targets(page, tag)
    return problems


def check_replay(page, tag: str, width: int) -> list[str]:
    """The replay player: Open replay, the controls, a chip and its evidence, reduced motion."""
    problems: list[str] = []
    phone = width <= 600
    items = ".thread > *"

    def count(selector: str) -> int:
        return page.locator(selector).count()

    page.evaluate("location.hash = '#/runs/e1/w01'")
    if phone:
        page.click("#tab-evidence")  # the facts sit in the inspector, a tab on a phone
    page.wait_for_selector("#open-replay")
    page.click("#open-replay")
    page.wait_for_selector(".controls")
    if "w01" not in page.locator("#chat-body h2").first.inner_text():
        problems.append(f"{tag}: the player does not show window w01")
    if count(items) != 1:
        problems.append(f"{tag}: the replay starts with {count(items)} items, expected 1")
    page.get_by_role("button", name="Step", exact=True).click()
    if count(items) != 2 or "t1" not in page.locator("#replay-live").inner_text():
        problems.append(f"{tag}: Step did not reveal one tool call and say so")
    head = page.locator(".toolhead").first
    head.click()
    body_open = page.locator(".toolbody").first.is_visible()
    if head.get_attribute("aria-expanded") != "true" or not body_open:
        problems.append(f"{tag}: the tool card did not open")
    page.get_by_role("button", name="Show all", exact=True).click()
    if count(items) != 4:
        problems.append(f"{tag}: Show all gave {count(items)} items, expected 4")
    problems += small_targets(page, tag + " replay")
    scroll_w, inner_w = page.evaluate("[document.documentElement.scrollWidth, innerWidth]")
    if scroll_w > inner_w:
        problems.append(f"{tag}: sideways page scroll in the player ({scroll_w} > {inner_w})")

    chip = page.locator(".chip").first
    chip.click()
    if chip.get_attribute("aria-pressed") != "true":
        problems.append(f"{tag}: the chip is not pressed after a click")
    if phone and page.locator("#app").get_attribute("data-tab") != "evidence":
        problems.append(f"{tag}: the evidence tab was not selected after a chip click")
    if not page.locator("#evidence td.hit").first.is_visible():
        problems.append(f"{tag}: no highlighted cell in the evidence table")
    elif page.locator("#evidence td.hit").first.inner_text() != "0.064":
        problems.append(f"{tag}: the highlighted cell is not the cited value")
    if phone:
        page.click("#tab-chat")

    page.get_by_role("button", name="Restart", exact=True).click()
    page.get_by_role("button", name="Play", exact=True).click()
    page.wait_for_selector(".thread > *:nth-child(4)", timeout=8000)

    page.emulate_media(reduced_motion="reduce")
    page.evaluate("location.hash = '#/chat/w04'")
    page.wait_for_selector(".controls")
    if count(items) != 3 or count(".msg.stopped") != 1:
        problems.append(f"{tag}: reduced motion did not show the stopped window at once")
    page.emulate_media(reduced_motion="no-preference")
    return problems


def check_width(browser, base: str, width: int) -> list[str]:
    problems: list[str] = []
    context = browser.new_context(viewport={"width": width, "height": 800})
    page = context.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.add_init_script(WATCH_JS)
    page.goto(base + PAGE)
    page.wait_for_selector("html[data-js]")
    page.wait_for_load_state("networkidle")
    tag = f"{width}px"

    if not page.locator("#load-failed").is_hidden():
        problems.append(f"{tag}: the data did not load")
    scroll_w, inner_w = page.evaluate("[document.documentElement.scrollWidth, innerWidth]")
    if scroll_w > inner_w:
        problems.append(f"{tag}: sideways scroll ({scroll_w} > {inner_w})")
    for name, w, h in page.evaluate(BUTTONS_JS):
        if h < MIN_TARGET or w < MIN_TARGET:
            problems.append(f"{tag}: small target {name!r} {w:.0f}x{h:.0f}")

    page.click("#nav-runs")
    page.wait_for_selector("#view-runs:not([hidden])")
    if page.evaluate("document.activeElement.id") != "view-title":
        problems.append(f"{tag}: the focus did not move to the view heading")
    if page.locator("#view-title").inner_text() != "Run explorer":
        problems.append(f"{tag}: the heading did not change")
    page.evaluate("location.hash = '#/nothing'")
    page.wait_for_selector("#view-chat:not([hidden])")
    if page.locator("#nav-chat").get_attribute("aria-current") != "page":
        problems.append(f"{tag}: an unknown hash did not go to chat")

    if width <= 600:
        page.click("#menu")
        if page.locator("#menu").get_attribute("aria-expanded") != "true":
            problems.append(f"{tag}: the menu did not open")
        if not page.locator("#sessions").is_visible():
            problems.append(f"{tag}: the sessions list stayed hidden")
        page.click("#tab-evidence")
        if not page.locator("#panel-evidence").is_visible():
            problems.append(f"{tag}: the evidence tab shows nothing")
        page.click("#tab-chat")

    problems += check_runs(page, tag, width)
    problems += check_replay(page, tag, width)

    before = page.evaluate("document.documentElement.getAttribute('data-theme')")
    page.click("#theme")
    after = page.evaluate("document.documentElement.getAttribute('data-theme')")
    page.reload()
    page.wait_for_selector("html[data-js]")
    kept = page.evaluate("document.documentElement.getAttribute('data-theme')")
    if after is None or after == before or kept != after:
        problems.append(f"{tag}: the theme did not persist ({before} -> {after} -> {kept})")

    csp = page.evaluate("window.__csp")
    if csp:
        problems.append(f"{tag}: CSP violations {csp}")
    problems += [f"{tag}: console error {m}" for m in errors]
    context.close()
    return problems


PWA_JS = """async () => {
  const reg = await navigator.serviceWorker.ready;
  const names = await caches.keys();
  const out = {scope: reg.scope, names, urls: []};
  for (const n of names) {
    const cache = await caches.open(n);
    out.urls.push(...(await cache.keys()).map((r) => new URL(r.url).pathname));
  }
  return out;
}"""
CACHE_NAME_PREFIX = "cerberus-console-"
NEVER_CACHED = ("/api/", "oauth", "token", "cognito", "login", "config.json", "live.json")


def check_pwa(browser, base: str) -> list[str]:
    """The service worker, the cache list, the manifest and offline (plan 19.3)."""
    problems: list[str] = []
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.add_init_script(WATCH_JS)
    requested: list[str] = []
    page.on("request", lambda r: requested.append(r.url))
    page.goto(base + PAGE)
    page.wait_for_selector("html[data-js]")
    state = page.evaluate(PWA_JS)
    if state["scope"] != base + "/console/":
        problems.append(f"pwa: the worker scope is {state['scope']}, expected /console/")
    page.reload()
    page.wait_for_selector("html[data-js]")
    if not page.evaluate("Boolean(navigator.serviceWorker.controller)"):
        page.wait_for_function("Boolean(navigator.serviceWorker.controller)", timeout=5000)
    state = page.evaluate(PWA_JS)
    if len(state["names"]) != 1 or not state["names"][0].startswith(CACHE_NAME_PREFIX):
        problems.append(f"pwa: unexpected caches {state['names']}")
    if len(state["urls"]) != 5 or any(not u.startswith("/console/") for u in state["urls"]):
        problems.append(f"pwa: the cache holds {state['urls']}, expected 5 files in /console/")
    for url in state["urls"]:
        if any(bad in url.lower() for bad in NEVER_CACHED):
            problems.append(f"pwa: a path that must not be cached is in the cache: {url}")

    manifest_href = page.get_attribute("link[rel=manifest]", "href")
    manifest = page.evaluate("async (h) => (await (await fetch(h)).json())", manifest_href)
    if manifest["display"] != "standalone" or manifest["start_url"] != "index.html":
        problems.append("pwa: the manifest display or start_url is wrong")
    for icon in manifest["icons"]:
        size = page.evaluate(
            "async (h) => { const b = await createImageBitmap(await (await fetch(h)).blob());"
            " return b.width + 'x' + b.height; }",
            icon["src"],
        )
        if size != icon["sizes"]:
            problems.append(f"pwa: icon {icon['src']} is {size}, the manifest says {icon['sizes']}")

    # A request that is not on the list must reach the network and never enter the cache.
    page.evaluate("fetch('/api/never-cached').catch(() => null)")
    page.evaluate("fetch('/console/config.json').catch(() => null)")
    page.wait_for_timeout(300)
    after = page.evaluate(PWA_JS)
    if any("never-cached" in u or "config.json" in u for u in after["urls"]):
        problems.append("pwa: an unlisted path entered the cache")
    if not any(u.endswith("/api/never-cached") for u in requested):
        problems.append("pwa: the API request did not go to the network")

    # Offline: the shell comes from the cache and says it is offline; the notice page works too.
    context.set_offline(True)
    page.reload()
    page.wait_for_selector("html[data-js]")
    if page.locator("#offline").is_hidden():
        problems.append("pwa: the offline banner is not shown when offline")
    page.wait_for_selector("#view-chat:not([hidden])")
    page.goto(base + "/console/offline.html")
    if "offline" not in page.locator("main").inner_text().lower():
        problems.append("pwa: the offline notice page has no notice")
    context.set_offline(False)

    csp = page.evaluate("window.__csp || []")
    if csp:
        problems.append(f"pwa: CSP violations {csp}")
    # The two probe requests above are meant to get a 404 from the preview server.
    expected = ("net::ERR_INTERNET_DISCONNECTED", "status of 404")
    problems += [f"pwa: console error {m}" for m in errors if not any(x in m for x in expected)]
    context.close()
    return problems


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="console_ui_check")
    parser.add_argument("--dir", type=Path, default=Path("site-dist"))
    parser.add_argument("--chromium", default=None)
    args = parser.parse_args(argv)
    if not (args.dir / "console" / "index.html").is_file():
        print(f"{args.dir}/console/index.html not found. Run `make console-site` first.")
        return 1
    from cerberus_live_check.browser import find_chromium, launched

    server = serve.make_server(args.dir, 0)
    base = f"http://{serve.HOST}:{server.server_address[1]}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    problems: list[str] = []
    try:
        with launched(find_chromium(args.chromium)) as browser:
            for width in WIDTHS:
                problems += check_width(browser, base, width)
            problems += check_pwa(browser, base)
    finally:
        server.shutdown()
    for p in problems:
        print("FAIL", p)
    print("console-ui-check:", "FAILED" if problems else f"ok at {', '.join(map(str, WIDTHS))} px")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
