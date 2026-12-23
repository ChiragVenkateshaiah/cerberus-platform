import type { Locator, Page } from "@playwright/test";
import { blockingViolations, connect } from "./helpers";
import { expect, readViolations, test } from "./fixtures";

// The owner mark dialog (ADR 0045 D2, D4, D5). GET /api/inv/findings and POST /api/inv/decisions are answered by
// page.route, so the list and the reply are fixed. The last case has no route for the POST: it reaches the real server
// (run with --investigator --decisions by playwright.config.ts), which refuses an unknown item with item_unknown.
// Every check reads the live state at poll time (locator assertions retry).

const FINDINGS_PATH = /\/api\/inv\/findings$/;
const DECISIONS_PATH = /\/api\/inv\/decisions$/;
const HASH = "a".repeat(64);
const ESC_NOTE = `<img src=x onerror="window.__pwned=1"><b>bold</b> <script>x</script>`;

type Posted = { item_id: string; item_sha256: string; mark: string; note?: string };

/** One row of the list, as the server sends it. The item has its hash, so marks are on for it. */
function item(over: Record<string, unknown>) {
  return {
    id: "triage:a1",
    kind: "triage",
    title: "first",
    status: "finding",
    finding: true,
    cited: "1 of 3",
    subject: "alpha",
    numbers: [],
    note: "",
    item_sha256: HASH,
    ...over,
  };
}

/** The list with the four required fields. The decision log is on unless a case says otherwise. */
const LIST = (items: unknown[], over: Record<string, unknown> = {}) => ({
  ok: true,
  items,
  total: items.length,
  truncated: false,
  skipped: 0,
  decisions: true,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
  ...over,
});

const ACCEPTED = {
  ok: true,
  unchanged: false,
  owner_mark: { at: "2026-12-23T10:00:00Z", mark: "approved", note: "", state: "current" },
};

/** Answers the findings request. Each request URL is recorded; the server is not asked. */
async function mockFindings(page: Page, body: unknown): Promise<string[]> {
  const urls: string[] = [];
  await page.route(FINDINGS_PATH, async (route) => {
    urls.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return urls;
}

/** Answers the decision request with the status and body. Each posted body is recorded; a delay holds the reply. */
async function mockDecision(page: Page, body: unknown, status = 200, delayMs = 0): Promise<Posted[]> {
  const posts: Posted[] = [];
  await page.route(DECISIONS_PATH, async (route) => {
    posts.push(route.request().postDataJSON() as Posted);
    if (delayMs > 0) await new Promise((done) => setTimeout(done, delayMs));
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return posts;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Findings and reviews" });
const markDialog = (page: Page) => page.getByRole("alertdialog", { name: "Owner mark" });
const marked = (page: Page): Locator => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });
const noButton = (page: Page) => markDialog(page).getByRole("button", { name: "No", exact: true });
const approveButton = (page: Page) => markDialog(page).getByRole("button", { name: "Mark approved", exact: true });
const noteField = (page: Page) => markDialog(page).getByLabel("Note (optional, 200 characters at most)");

/** Opens the findings dialog from the composer, and waits for the first row to hold the focus. */
async function openFromComposer(page: Page): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially("/findings");
  await draft(page).press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

/** Opens the findings dialog, then the mark dialog of the marked row (key m). No has the focus. */
async function openMarkDialog(page: Page): Promise<void> {
  await openFromComposer(page);
  await page.keyboard.press("m");
  await expect(markDialog(page)).toBeVisible();
  await expect(noButton(page)).toBeFocused();
}

test.describe("owner mark dialog", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("m opens the dialog with No focused; Enter on No sends no request and the row keeps the focus", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, ACCEPTED);
    await openMarkDialog(page);
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toBeHidden();
    await expect(marked(page)).toBeFocused();
    expect(posts).toHaveLength(0);
  });

  test("Escape sends no request, and focus returns to the opened row", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, ACCEPTED);
    await openMarkDialog(page);
    await page.keyboard.press("Escape");
    await expect(markDialog(page)).toBeHidden();
    await expect(marked(page)).toBeFocused();
    expect(posts).toHaveLength(0);
  });

  test("Tab and Shift+Tab stay inside the mark dialog", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    await openMarkDialog(page);
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null)).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null)).toBe(true);
    }
  });

  test("Tab to Mark approved and Enter sends one request; the detail then shows the mark, and the list is not read again", async ({ page }) => {
    const urls = await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, ACCEPTED);
    await openMarkDialog(page);
    await page.keyboard.press("Tab");
    await expect(approveButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toBeHidden();
    expect(posts).toEqual([{ item_id: "triage:a1", item_sha256: HASH, mark: "approved" }]);
    await expect(dialog(page)).toContainText("Mark saved.");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("Owner mark: approved (record only)");
    expect(urls).toHaveLength(1);
  });

  test("a double Enter on Mark approved sends one request", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, ACCEPTED, 200, 400);
    await openMarkDialog(page);
    await page.keyboard.press("Tab");
    await approveButton(page).press("Enter");
    await approveButton(page).press("Enter");
    await expect(markDialog(page)).toBeHidden();
    expect(posts).toHaveLength(1);
  });

  test("the note field refuses a 201st character, and a note_refused reply shows the fixed text and keeps the dialog open", async ({ page, guard }) => {
    guard.allowCsp = true; // the 422 logs one console error on purpose; the CSP check is read below
    await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, { ok: false, error: "note_refused", text: "SERVER TEXT" }, 422);
    await openMarkDialog(page);
    await noteField(page).pressSequentially("x".repeat(201));
    await expect(noteField(page)).toHaveValue("x".repeat(200));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(approveButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toContainText("The note is over 200 characters or has control characters.");
    await expect(markDialog(page)).not.toContainText("SERVER TEXT");
    await expect(markDialog(page)).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(await readViolations(page)).toEqual([]);
  });

  test("a hostile note is typed and sent as text only: no markup runs and no element is made", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, ACCEPTED);
    await openMarkDialog(page);
    await noteField(page).fill(ESC_NOTE);
    await expect(noteField(page)).toHaveValue(ESC_NOTE);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toBeHidden();
    expect(posts).toEqual([{ item_id: "triage:a1", item_sha256: HASH, mark: "approved", note: ESC_NOTE }]);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(dialog(page).locator("img")).toHaveCount(0);
    await expect(dialog(page).locator("b")).toHaveCount(0);
  });

  test("a changed mark shows changed since the mark in the detail", async ({ page }) => {
    const owner = { at: "2026-12-23T10:00:00Z", mark: "approved", note: "", state: "changed" };
    await mockFindings(page, LIST([item({ owner_mark: owner })]));
    await openFromComposer(page);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("Owner mark: approved (record only) (changed since the mark)");
  });

  test("a changed reply (item_changed) closes the dialog, shows the fixed text and reads the list again", async ({ page, guard }) => {
    guard.allowCsp = true; // the 409 logs one console error on purpose; the CSP check is read below
    const urls = await mockFindings(page, LIST([item({})]));
    const posts = await mockDecision(page, { ok: false, error: "item_changed", text: "SERVER TEXT" }, 409);
    await openMarkDialog(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toBeHidden();
    await expect(dialog(page)).toContainText("The item changed. Reload the list.");
    await expect.poll(() => urls.length).toBe(2);
    expect(posts).toHaveLength(1);
    expect(await readViolations(page)).toEqual([]);
  });

  test("decisions false: no Mark button, no m key, no owner text and no scope line", async ({ page }) => {
    await mockFindings(page, LIST([item({})], { decisions: false }));
    await openFromComposer(page);
    await expect(dialog(page)).not.toContainText("scope:");
    await page.keyboard.press("m");
    await expect(markDialog(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("id: triage:a1");
    await expect(dialog(page).getByRole("button", { name: "Mark...", exact: true })).toHaveCount(0);
    await expect(dialog(page)).not.toContainText("Owner mark");
    await expect(dialog(page)).not.toContainText("Marks ignored");
  });

  test("marks ignored: the fixed text shows, and no Mark button and no m key", async ({ page }) => {
    await mockFindings(page, LIST([item({})], { marks_ignored: true, marks_ignored_lines: 2 }));
    await openFromComposer(page);
    await expect(dialog(page)).toContainText("Marks ignored: the decision log is not usable. Move the file and restart.");
    await page.keyboard.press("m");
    await expect(markDialog(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("button", { name: "Mark...", exact: true })).toHaveCount(0);
  });

  test("the scope line shows in the header when the decision log is on", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    await openFromComposer(page);
    await expect(dialog(page)).toContainText("scope: cerberus");
  });

  test("an unknown item on the real server shows the item_unknown text", async ({ page, guard }) => {
    guard.allowCsp = true; // the 404 logs one console error on purpose; the CSP check is read below
    // Only the list is mocked. The POST goes to the real server, which has no item with this id.
    await mockFindings(page, LIST([item({ id: "triage:ghost" })]));
    await openMarkDialog(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(markDialog(page)).toContainText("That item is not in the list.");
    await expect(markDialog(page)).toBeVisible();
    expect(await readViolations(page)).toEqual([]);
  });

  test("a focused mark button shows a visible focus outline", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    await openMarkDialog(page);
    await page.keyboard.press("Tab");
    await expect(approveButton(page)).toBeFocused();
    expect(await approveButton(page).evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
  });

  test("axe: the open mark dialog and the list have no serious or critical violation", async ({ page }) => {
    await mockFindings(page, LIST([item({})]));
    await openMarkDialog(page);
    expect(await blockingViolations(page)).toEqual([]);
  });
});
