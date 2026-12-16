import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ADR 0039 D3, ADR 0040 D2 and D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify.
// The Connect view against the real server with the fake model. The server writes its token under
// the throwaway HOME of playwright.config.ts; this spec reads it from there and never prints it.

const TOKEN_FILE = join(tmpdir(), "cerberus-web-e2e-home", ".cerberus", "console.token");
const REFUSED = "Token refused. Another server may have replaced it. Restart one server.";

async function openConnect(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
    });
  });
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

// Every place the page can keep or show the token: storage, cookies, the URL and the markup.
async function tokenExposure(page: Page, secret: string) {
  return page.evaluate((needle) => {
    const entries = (s: Storage) =>
      Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i) ?? "")}`);
    return {
      storage: [...entries(localStorage), ...entries(sessionStorage)].some((e) => e.includes(needle)),
      cookie: document.cookie.includes(needle),
      url: location.href.includes(needle),
      markup: document.documentElement.outerHTML.includes(needle),
      forms: document.querySelectorAll("form").length,
    };
  }, secret);
}

test("a wrong token shows the fixed refused text and clears the input", async ({ page }) => {
  await openConnect(page);
  const input = page.getByLabel("Access token");
  await input.fill("0".repeat(64));
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText(REFUSED)).toBeVisible();
  await expect(input).toHaveValue("");
  expect(await cspViolations(page)).toEqual([]);
});

test("the right token connects with Enter, and the token is in no storage, cookie, URL or page", async ({ page }) => {
  await openConnect(page);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  expect(token.length).toBeGreaterThanOrEqual(32);
  const input = page.getByLabel("Access token");
  await input.fill(token);
  await input.press("Enter");
  await expect(page.getByRole("log", { name: "Timeline" })).toBeVisible();
  expect(await tokenExposure(page, token)).toEqual({ storage: false, cookie: false, url: false, markup: false, forms: 0 });
  expect(await cspViolations(page)).toEqual([]);
});

test("Tab reaches the input with a visible focus outline", async ({ page }) => {
  await openConnect(page);
  // The section buttons come first in the Tab order, so Tab until the input has the focus.
  const input = page.getByLabel("Access token");
  for (let i = 0; i < 12 && !(await input.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(input).toBeFocused();
  expect(await input.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
});
