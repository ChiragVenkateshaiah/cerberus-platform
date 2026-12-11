import { expect, expectAxeClean, readViolations, test } from "./fixtures";

test("the CSP header carries a fresh nonce and never unsafe-inline or unsafe-eval", async ({ request }) => {
  const a = await request.get("/");
  const b = await request.get("/");
  const csp = a.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/style-src 'self' 'nonce-[A-Za-z0-9_-]+'/);
  expect(csp).not.toContain("unsafe-inline");
  expect(csp).not.toContain("unsafe-eval");
  const nonce = (h: string) => /'nonce-([^']+)'/.exec(h)?.[1];
  expect(nonce(csp)).not.toBe(nonce(b.headers()["content-security-policy"] ?? ""));
  // The built page: the nonce contract placeholder was replaced by the same nonce.
  const html = await a.text();
  expect(html).not.toContain("__CSP_NONCE__");
  expect(html).toContain(`<meta name="csp-nonce" content="${nonce(csp)}"`);
  expect(html).not.toMatch(/<style|<script(?![^>]*\bsrc=)/); // no inline code in the shell
});

test("Trusted Types is enforced and the app renders with it: no violation, axe clean", async ({ page, request }) => {
  const csp = (await request.get("/")).headers()["content-security-policy"] ?? "";
  expect(csp).toContain("require-trusted-types-for 'script'");
  expect(csp).not.toMatch(/(^|;\s*)trusted-types\s/); // no policy allowlist: the app creates no policy
  await page.goto("/");
  await expect(page.locator("#library-title")).toBeAttached(); // hidden on a phone, still in the DOM
  const list = page.locator("#library-title ~ div.overflow-y-auto");
  await expect(list.locator("li").first()).toBeAttached(); // the library rendered
  expect(await list.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
  expect(await page.locator("[data-radix-scroll-area-viewport]").count()).toBe(0);
  await page.waitForLoadState("networkidle");
  await expectAxeClean(page);
  expect(await readViolations(page)).toEqual([]);
});

test("control: an inline style without the nonce IS blocked (the listener works)", async ({ page, guard }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.textContent = "body{outline:3px solid red}";
    document.head.append(s);
  });
  const seen = await readViolations(page);
  expect(seen.some((v) => v.startsWith("style-src"))).toBe(true);
  guard.allowCsp = true; // this test caused the violation on purpose
});

test("control: a string write to innerHTML IS blocked by Trusted Types (the listener works)", async ({ page, guard }) => {
  await page.goto("/");
  const threw = await page.evaluate(() => {
    try {
      document.createElement("div").innerHTML = "<b>x</b>";
      return false;
    } catch {
      return true;
    }
  });
  expect(threw).toBe(true);
  const seen = await readViolations(page);
  expect(seen.some((v) => v.startsWith("require-trusted-types-for"))).toBe(true);
  guard.allowCsp = true; // this test caused the violation on purpose
});
