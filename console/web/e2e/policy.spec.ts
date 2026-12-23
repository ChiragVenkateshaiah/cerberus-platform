import type { Locator, Page } from "@playwright/test";
import { blockingViolations, connect } from "./helpers";
import { expect, test } from "./fixtures";

// The tool policy dialog (card 21.20s, PR 2). GET /api/inv/policy is answered by page.route, so the view is fixed and no
// request reaches the server. The dialog is read only: its one button is Close. The findings list is mocked too, to show
// that /policy never reads it. Every list check reads the marked row at poll time, never an id read before a key.

const POLICY_PATH = /\/api\/inv\/policy$/;
const FINDINGS_PATH = /\/api\/inv\/findings$/;
const ESC = "\u001b";

const LIMITS = {
  calls_per_turn: 3,
  result_bytes: 16384,
  turn_result_tokens: 8000,
  calls_per_session: 12,
  arguments: 4,
  message_bytes: 4096,
};

/** The view as the server sends it: one tool, then twelve gated functions. The schema pattern of a name is a-z, space, dash. */
function view(over: Record<string, unknown> = {}) {
  const gated = Array.from({ length: 12 }, (_, i) => ({
    kind: "gated",
    name: `gate ${String.fromCharCode(97 + i)}`,
    reads: "none",
    allowed: false,
    reason: "off: needs its own ADR",
  }));
  return {
    ok: true,
    scope: "cerberus",
    live: false,
    decisions: false,
    limits: LIMITS,
    rows: [{ kind: "tool", name: "status", reads: "recorded data", allowed: true, reason: "recorded data, aggregates only" }, ...gated],
    ...over,
  };
}

/** Answers the policy request with the body. Each request URL is recorded; the server is not asked. */
async function mockPolicy(page: Page, body: unknown, status = 200): Promise<string[]> {
  const urls: string[] = [];
  await page.route(POLICY_PATH, async (route) => {
    urls.push(route.request().url());
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return urls;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Tool policy" });
const rows = (page: Page) => dialog(page).getByRole("listbox").getByRole("option");
const marked = (page: Page): Locator => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });

/** Opens the dialog from the composer, then waits for the first row to take the focus. */
async function openFromComposer(page: Page): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially("/policy");
  await draft(page).press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

test.describe("tool policy dialog", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("open from the palette: the title, the header and the first row show, with focus in the list", async ({ page }) => {
    const urls = await mockPolicy(page, view());
    const findingsUrls: string[] = [];
    await page.route(FINDINGS_PATH, (route) => {
      findingsUrls.push(route.request().url());
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
    await page.getByLabel("Filter commands").fill("policy");
    await page.getByLabel("Filter commands").press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("Tool policy");
    await expect(dialog(page)).toContainText("Read only. Set in code, not here.");
    await expect(dialog(page)).toContainText("3 calls a turn, 16 KiB a result, 8000 tokens of tool output a turn");
    await expect(rows(page)).toHaveCount(16);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
    await expect(marked(page)).toContainText("tool  status  allowed");
    expect(urls).toHaveLength(1);
    // The policy never reads the findings.
    expect(findingsUrls).toHaveLength(0);
  });

  test("open from the composer: the request has no query and no token in the URL, and the dialog has only Close", async ({ page }) => {
    const urls = await mockPolicy(page, view());
    await openFromComposer(page);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0] ?? "");
    expect(url.pathname).toBe("/api/inv/policy");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    await expect(dialog(page).getByRole("button")).toHaveCount(1);
    await expect(dialog(page).getByRole("button", { name: "Close" })).toBeVisible();
    await expect(dialog(page).getByRole("button", { name: /approve|edit|mark/i })).toHaveCount(0);
  });

  test("keys: arrows, Home and End stop at the ends; PageDown and PageUp move ten rows and clamp", async ({ page }) => {
    await mockPolicy(page, view());
    await openFromComposer(page);
    await expect(marked(page)).toContainText("tool  status");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("tool  status");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("aws  status");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("tool  status");
    await page.keyboard.press("End");
    await expect(marked(page)).toContainText("gate l");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("gate l");
    await page.keyboard.press("Home");
    await expect(marked(page)).toContainText("tool  status");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("gate g");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("gate l");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("gate l");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("gate b");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("tool  status");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("tool  status");
    await expect(marked(page)).toBeFocused();
    await expect(marked(page)).toHaveCount(1);
  });

  test("Escape closes the dialog, and the composer gets the focus back", async ({ page }) => {
    await mockPolicy(page, view());
    await openFromComposer(page);
    // Wait for the focus on the marked row before the key: a key sent before that is lost on slow runners.
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("Tab keeps the focus inside the dialog", async ({ page }) => {
    await mockPolicy(page, view());
    await openFromComposer(page);
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null);
      expect(inside).toBe(true);
    }
  });

  test("a failed read shows the fixed text and no server text; Escape closes the dialog", async ({ page, guard }) => {
    guard.allowCsp = true; // the 500 logs one console error on purpose
    await mockPolicy(page, { ok: false, error: "internal", text: "SERVER TEXT <b>no</b>" }, 500);
    await draft(page).focus();
    await draft(page).pressSequentially("/policy");
    await draft(page).press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("The tool policy could not be read.");
    await expect(dialog(page)).not.toContainText("SERVER TEXT");
    await expect(dialog(page).locator("b")).toHaveCount(0);
    // Tab keeps the focus inside the dialog, also when no row is shown.
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("a body that breaks the schema shows the fixed failed text, and no row", async ({ page, guard }) => {
    guard.allowCsp = true; // the client refuses the body; the console logs the refusal
    await mockPolicy(page, view({ extra: "not in the schema" }));
    await draft(page).focus();
    await draft(page).pressSequentially("/policy");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("The tool policy could not be read.");
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  });

  test("a reason with an escape byte is refused by the schema: the failed text shows", async ({ page, guard }) => {
    guard.allowCsp = true;
    await mockPolicy(page, view({ rows: [{ kind: "tool", name: "status", reads: "none", allowed: true, reason: `${ESC}[2J bad` }] }));
    await draft(page).focus();
    await draft(page).pressSequentially("/policy");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("The tool policy could not be read.");
    await expect(dialog(page)).not.toContainText("[2J");
  });

  test("axe: the open policy dialog has no serious or critical violation", async ({ page }) => {
    await mockPolicy(page, view());
    await openFromComposer(page);
    await expect(marked(page)).toHaveCount(1);
    expect(await blockingViolations(page)).toEqual([]);
  });
});
