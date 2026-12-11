import { expect, readViolations, test } from "./fixtures";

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

test("Radix ScrollArea injects an inline style; the per-response nonce lets it through", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#library-title")).toBeAttached(); // hidden on a phone, still in the DOM
  const styles = await page.evaluate(() =>
    [...document.querySelectorAll("style")].map((s) => ({
      nonce: s.nonce, // the attribute is hidden after parse; the property keeps it
      text: s.textContent ?? "",
    })),
  );
  expect(styles.length).toBeGreaterThan(0);
  const radix = styles.filter((s) => s.text.includes("data-radix-scroll-area-viewport"));
  expect(radix.length).toBeGreaterThan(0);
  const meta = await page.locator('meta[name="csp-nonce"]').getAttribute("content");
  for (const s of radix) expect(s.nonce).toBe(meta);
  // The style took effect: the viewport hides the native scrollbar.
  const sb = await page
    .locator("[data-radix-scroll-area-viewport]")
    .first()
    .evaluate((el) => getComputedStyle(el).scrollbarWidth);
  expect(sb).toBe("none");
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

test("Trusted Types: require-trusted-types-for 'script' is NOT adopted (Radix ScrollArea sets innerHTML)", async ({ page, guard }) => {
  // The directive is added to the document response here only, as the server would add it.
  // 21.3 finding: React 19, Radix Tabs and TanStack Query raise no violation, but Radix
  // ScrollArea writes its <style> through innerHTML, which a Trusted Types policy blocks, and
  // the app then does not render. So the directive is not added to the server. If this test
  // fails because the list is empty, ScrollArea is gone: the directive can be adopted.
  await page.route("**/", async (route) => {
    const res = await route.fetch();
    const csp = `${res.headers()["content-security-policy"]}; require-trusted-types-for 'script'`;
    await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": csp } });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const seen = await readViolations(page);
  guard.allowCsp = true; // the violations are the result under test
  expect(seen.length).toBeGreaterThan(0);
  for (const v of seen) {
    expect(v).toContain("require-trusted-types-for");
    expect(v).toContain("data-radix-scroll-area-viewport");
  }
});
