import type { Page, Request } from "@playwright/test";

import { expect, test } from "./fixtures";

// ADR 0040 D2. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The health probe decides
// whether the Investigator nav shows. Each test answers GET /api/health with page.route, so the server flag is not
// used. A false, malformed or hostile body hides the Investigator and shows Replay for #/investigator, and no
// /api/inv request is made.

const HEALTH = "**/api/health";
const nav = (page: Page) => page.getByRole("navigation", { name: "Console sections" });
const investigatorButton = (page: Page) => nav(page).getByRole("button", { name: "Investigator", exact: true });
const replayHeading = "Watch an incident investigation, step by step";

/** Answers the health request with one fixed body and status. */
async function answerHealth(page: Page, body: string, status = 200): Promise<void> {
  await page.route(HEALTH, (route) =>
    route.fulfill({ status, contentType: "application/json", body }),
  );
}

/** Opens the page and waits until the health request has answered. The Investigator then shows or hides. */
async function openAndWaitForHealth(page: Page, hash: string): Promise<Request[]> {
  const inv: Request[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/inv")) inv.push(r);
  });
  const health = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/health");
  await page.goto(hash);
  await health;
  return inv;
}

test("investigator false: the nav hides the Investigator, #/investigator shows Replay without rewriting the address, and no /api/inv request is made", async ({
  page,
}) => {
  await answerHealth(page, JSON.stringify({ ok: true, mode: "recorded", frontend: "dist", investigator: false }));
  const inv = await openAndWaitForHealth(page, "/#/investigator");
  await expect(page).toHaveURL(/#\/investigator$/); // the address is not rewritten: no new history entry
  await expect(page.getByRole("button", { name: "Replay", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: replayHeading })).toBeVisible();
  await expect(investigatorButton(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Connect" })).toHaveCount(0);
  await expect(page.getByLabel("Access token")).toHaveCount(0);
  expect(inv.map((r) => r.url())).toEqual([]);
});

test("investigator true: the nav shows the Investigator and it opens the Connect view", async ({ page }) => {
  await answerHealth(page, JSON.stringify({ ok: true, mode: "recorded", frontend: "dist", investigator: true }));
  await openAndWaitForHealth(page, "/#/replay");
  await expect(investigatorButton(page)).toBeVisible();
  await investigatorButton(page).click();
  await expect(page).toHaveURL(/#\/investigator$/);
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
});

// Each malformed body gets its own test, so each one loads the page fresh. A hash change alone does not reload it.
const MALFORMED: [string, string][] = [
  ["a string flag", JSON.stringify({ ok: true, investigator: "true" })],
  ["a number flag", JSON.stringify({ ok: true, investigator: 1 })],
  ["a missing flag", JSON.stringify({ ok: true, mode: "recorded" })],
  ["a body that is not ok", JSON.stringify({ ok: false, investigator: true })],
  ["a body that is not JSON", "<html>not json</html>"],
];

for (const [name, body] of MALFORMED) {
  test(`a health body with ${name} hides the Investigator (fail closed)`, async ({ page }) => {
    await answerHealth(page, body);
    const inv = await openAndWaitForHealth(page, "/#/investigator");
    await expect(page).toHaveURL(/#\/investigator$/); // the address is not rewritten: no new history entry
    await expect(page.getByRole("button", { name: "Replay", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(investigatorButton(page)).toHaveCount(0);
    expect(inv.map((r) => r.url())).toEqual([]);
  });
}

test("a hostile health body is shown nowhere", async ({ page }) => {
  const hostile = {
    ok: true,
    mode: "<img src=x onerror=alert(1)>",
    frontend: "<script>alert(2)</script>",
    investigator: false,
    label: "<a href=https://example.invalid>Investigator</a>",
  };
  await answerHealth(page, JSON.stringify(hostile));
  await openAndWaitForHealth(page, "/#/replay");
  await expect(page.getByRole("heading", { name: replayHeading })).toBeVisible();
  await expect(investigatorButton(page)).toHaveCount(0);
  // The page's own module scripts are in the head, so the check reads the text and the links of the page.
  const text = await page.locator("body").textContent();
  expect(text).not.toMatch(/onerror|alert\(|<img|<script/);
  await expect(page.locator("a[href*='example.invalid']")).toHaveCount(0);
  await expect(page.locator("img")).toHaveCount(0);
});
