"""Browser check of the Cerberus Console shell (plan 19.1b PR1). Local only: not in CI or verify.

Run `make console-ui-check`. It serves the built site on 127.0.0.1 with the edge CSP, opens
/console/index.html in headless Chromium at 1280 and 390 px and checks that there is no
console error, no CSP violation, no sideways scroll, every visible button is at least 44 px,
the router moves the focus, the phone menu and tabs work, and the theme choice persists.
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
    finally:
        server.shutdown()
    for p in problems:
        print("FAIL", p)
    print("console-ui-check:", "FAILED" if problems else f"ok at {', '.join(map(str, WIDTHS))} px")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
