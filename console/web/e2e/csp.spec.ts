import { expect, readViolations, test } from "./fixtures";

// ADR 0040 D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The real server serves console/web/dist, so the
// headers, the CSP and the nonce are read from its responses. The expected values are the ones in
// console/cerberus_app/server.py (CSP_TEMPLATE and STATIC_HEADERS), copied here as text.

const STATIC_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const ROUTES: { hash: string; label: string }[] = [
  { hash: "#/replay", label: "Replay" },
  { hash: "#/runs", label: "Runs" },
  { hash: "#/security", label: "Security" },
  { hash: "#/investigator", label: "Investigator" },
];

const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1];

test("the page carries the security headers of the server", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  for (const [name, value] of Object.entries(STATIC_HEADERS)) {
    expect(headers[name], name).toBe(value);
  }
});

test("the CSP is the server policy, with a nonce, Trusted Types and no unsafe source", async ({ request }) => {
  const csp = (await request.get("/")).headers()["content-security-policy"] ?? "";
  const nonce = nonceOf(csp);
  expect(nonce).toBeTruthy();
  expect(csp).toBe(
    `default-src 'self'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; ` +
      "font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; " +
      "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; " +
      "require-trusted-types-for 'script'",
  );
  expect(csp).not.toContain("unsafe-inline");
  expect(csp).not.toContain("unsafe-eval");
});

test("each response has a fresh nonce, and the page carries that nonce", async ({ request }) => {
  const first = await request.get("/");
  const second = await request.get("/");
  const nonce = nonceOf(first.headers()["content-security-policy"] ?? "");
  expect(nonce).toBeTruthy();
  expect(nonceOf(second.headers()["content-security-policy"] ?? "")).not.toBe(nonce);
  const html = await first.text();
  expect(html).not.toContain("__CSP_NONCE__");
  expect(html).toContain(`<meta name="csp-nonce" content="${nonce}"`);
  // Every nonce attribute in the shell is the nonce of this response. No script or style lacks a source or a nonce.
  for (const m of html.matchAll(/nonce="([^"]*)"/g)) expect(m[1]).toBe(nonce);
  expect(html).not.toMatch(/<style(?![^>]*\bnonce=)/);
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
});

for (const route of ROUTES) {
  test(`${route.hash}: the screen shows and the page has no CSP violation`, async ({ page }) => {
    await page.goto(`/${route.hash}`);
    const nav = page.getByRole("navigation", { name: "Console sections" });
    await expect(nav.getByRole("button", { name: route.label, exact: true })).toHaveAttribute("aria-current", "page");
    expect(await readViolations(page)).toEqual([]);
  });
}

test("control: an inline style without the nonce IS blocked (the listener works)", async ({ page, guard }) => {
  await page.goto("/#/replay");
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.textContent = "body{outline:3px solid red}";
    document.head.append(s);
  });
  // The violation is reported after the script returns, so the check waits for it (no fixed delay).
  await expect
    .poll(async () => (await readViolations(page)).some((v) => v.startsWith("style-src")))
    .toBe(true);
  guard.allowCsp = true; // this test caused the violation on purpose
});
