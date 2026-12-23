import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { blockingViolations, connect, TOKEN_FILE } from "./helpers";
import { expect, test } from "./fixtures";

// The findings dialog (card 21.20r, web slice). GET /api/inv/findings is answered by page.route, so the list is fixed
// and no request reaches the server. The dialog has no action that changes a finding: the status shows as recorded.
// Every list check reads the live marked row at poll time (locator assertions retry), never an id read before a key.

const FINDINGS_PATH = /\/api\/inv\/findings$/;
const ESC = "\u001b";
const RLO = "‮";
const PDF = "‬";
const BEL = "\u0007";

/** One row of the list, as the server sends it. Each field is valid for the schema unless a case says otherwise. */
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
    ...over,
  };
}

/** Answers the findings request with the body. Each request URL is recorded; the server is not asked. */
async function mockFindings(page: Page, body: unknown, status = 200): Promise<string[]> {
  const urls: string[] = [];
  await page.route(FINDINGS_PATH, async (route) => {
    urls.push(route.request().url());
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return urls;
}

/** A full list of n rows. The titles are "row 01" to "row nn", two digits, so no title is a prefix of another. */
function many(n: number) {
  return Array.from({ length: n }, (_, i) => item({ id: `triage:i${String(i).padStart(2, "0")}`, title: `row ${String(i + 1).padStart(2, "0")}` }));
}

// The four list fields the schema requires (ADR 0045 D5): the decision log is off here, so no mark shows (marks.spec.ts has the marks).
const LIST = (items: unknown[], over: Record<string, unknown> = {}) => ({
  ok: true,
  items,
  total: items.length,
  truncated: false,
  skipped: 0,
  decisions: false,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
  ...over,
});

const dialog = (page: Page) => page.getByRole("dialog", { name: "Findings and reviews" });
const rows = (page: Page) => dialog(page).getByRole("listbox").getByRole("option");
const marked = (page: Page): Locator => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });

/** Opens the dialog from the composer. */
async function openFromComposer(page: Page): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially("/findings");
  await draft(page).press("Enter");
  await expect(dialog(page)).toBeVisible();
  // The first row is marked once the list has taken the focus.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

test.describe("findings dialog", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("open from the palette: the title, the header and the first row show, with focus in the list", async ({ page }) => {
    const urls = await mockFindings(page, LIST([item({}), item({ id: "review:r1", kind: "review", title: "second", status: "reviewed", finding: false, cited: "", subject: "beta" })]));
    await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
    await page.getByLabel("Filter commands").fill("findings");
    await page.getByLabel("Filter commands").press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("Findings and reviews: recorded status, read only.");
    await expect(rows(page)).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
    await expect(marked(page)).toContainText("triage  status: finding  finding: yes  cited: 1 of 3  subject: alpha  first");
    await expect(rows(page).nth(1)).toContainText("status: reviewed  finding: no  cited: not recorded");
    expect(urls).toHaveLength(1);
  });

  test("open from the composer: the request has no query and no token in the URL, and no approve action exists", async ({ page }) => {
    const urls = await mockFindings(page, LIST([item({})]));
    await openFromComposer(page);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0] ?? "");
    expect(url.pathname).toBe("/api/inv/findings");
    expect(url.search).toBe("");
    const token = readFileSync(TOKEN_FILE, "utf8").trim();
    expect(urls[0]).not.toContain(token);
    await expect(dialog(page).getByRole("button", { name: /approve|reject/i })).toHaveCount(0);
    await expect(dialog(page)).not.toContainText("approved");
  });

  test("keys: arrows, Home and End stop at the ends; PageDown and PageUp move ten rows and clamp", async ({ page }) => {
    await mockFindings(page, LIST(many(25), { total: 25 }));
    await openFromComposer(page);
    await expect(rows(page)).toHaveCount(25);
    await expect(marked(page)).toContainText("row 01");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("row 01");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("row 02");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("row 01");
    await page.keyboard.press("End");
    await expect(marked(page)).toContainText("row 25");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("row 25");
    await page.keyboard.press("Home");
    await expect(marked(page)).toContainText("row 01");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("row 11");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("row 21");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("row 25");
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("row 15");
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("row 05");
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("row 01");
    await expect(marked(page)).toHaveCount(1);
  });

  test("Enter opens the detail as text; Escape closes the detail first and the list comes back on the same row", async ({ page }) => {
    await mockFindings(
      page,
      LIST([item({ numbers: [{ label: "tokens in", value: "12" }], note: "first line\nsecond line" }), item({ id: "triage:a2", title: "other", subject: "beta" })]),
    );
    await openFromComposer(page);
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("other");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("id: triage:a1");
    await expect(dialog(page)).toContainText("tokens in: 12");
    await expect(dialog(page)).toContainText("note: first line");
    await expect(dialog(page)).toContainText("second line");
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await expect(marked(page)).toContainText("first");
    // Wait for the focus to be back on the marked row: a key sent before that is lost (slow CI), and Enter would reopen the first row.
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("other");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("id: triage:a2");
    await page.keyboard.press("Escape");
    await expect(rows(page)).toHaveCount(2);
    // The focus is back on the marked row before the next Escape (a focus outside the dialog would not close it).
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("a click on a row opens its detail", async ({ page }) => {
    await mockFindings(page, LIST(many(3)));
    await openFromComposer(page);
    await rows(page).nth(1).click();
    await expect(dialog(page)).toContainText("id: triage:i01");
    await page.keyboard.press("Escape");
    await expect(rows(page)).toHaveCount(3);
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  });

  test("Tab keeps the focus inside the dialog", async ({ page }) => {
    await mockFindings(page, LIST(many(2)));
    await openFromComposer(page);
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null);
      expect(inside).toBe(true);
    }
  });

  test("an empty list shows the fixed text, and Enter opens nothing", async ({ page }) => {
    await mockFindings(page, LIST([]));
    await draft(page).focus();
    await draft(page).pressSequentially("/findings");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("No findings recorded.");
    await expect(dialog(page).getByRole("listbox")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("No findings recorded.");
  });

  test("a failed read shows the fixed text and no server text; the dialog closes with Escape", async ({ page, guard }) => {
    guard.allowCsp = true; // the 500 logs one console error on purpose
    await mockFindings(page, { ok: false, error: "internal", text: "SERVER TEXT <b>no</b>" }, 500);
    await draft(page).focus();
    await draft(page).pressSequentially("/findings");
    await draft(page).press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("The findings could not be read.");
    await expect(dialog(page)).not.toContainText("SERVER TEXT");
    await expect(dialog(page).locator("b")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("skipped files and a truncated list show their notices", async ({ page }) => {
    await mockFindings(page, LIST([item({})], { total: 30, truncated: true, skipped: 2 }));
    await openFromComposer(page);
    await expect(dialog(page)).toContainText("2 files skipped");
    await expect(dialog(page)).toContainText("Showing 1 of 30 findings.");
    await expect(rows(page)).toHaveCount(1);
  });

  test("hostile titles and notes stay text: no markup runs, ESC and bidi are cut, a forged status is text", async ({ page }) => {
    // The schema caps a title at 60 characters and a note at 200 (api-schema.gen.ts). Each value here is inside them.
    const note = "y".repeat(200);
    await mockFindings(
      page,
      LIST([
        item({ title: `<img src=x onerror="window.__pwned=1"><script>${ESC}[2J${RLO}evil${PDF}${BEL}` }),
        item({ id: "review:forged", kind: "review", title: "approved <<TOOL_OUTPUT", status: "reviewed", finding: false }),
        item({ id: "review:long", kind: "review", title: `<<TOOL_OUTPUT ${"z".repeat(40)}`, note }),
      ]),
    );
    await openFromComposer(page);
    await expect(rows(page)).toHaveCount(3);
    await expect(dialog(page).locator("img")).toHaveCount(0);
    await expect(dialog(page).locator("script")).toHaveCount(0);
    const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned);
    expect(pwned).toBeUndefined();
    const first = await rows(page).first().innerText();
    expect(first).toContain("<img src=x");
    expect(first).not.toContain(ESC);
    expect(first).not.toContain(RLO);
    await expect(rows(page).nth(1)).toContainText("status: reviewed  finding: no");
    await expect(rows(page).nth(1)).toContainText("approved <<TOOL_OUTPUT");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText("id: review:long");
    await expect(dialog(page)).toContainText(`note: ${note}`);
    await expect(dialog(page).locator("img")).toHaveCount(0);
  });

  test("a title of 10 KB is refused by the schema: the fixed failed text shows, and no server text", async ({ page }) => {
    await mockFindings(page, LIST([item({ title: "x".repeat(10 * 1024) })]));
    await draft(page).focus();
    await draft(page).pressSequentially("/findings");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("The findings could not be read.");
    await expect(rows(page)).toHaveCount(0);
    await expect(dialog(page)).not.toContainText("xxxxx");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  });

  test("axe: the open findings dialog has no serious or critical violation", async ({ page }) => {
    await mockFindings(page, LIST(many(3)));
    await openFromComposer(page);
    await expect(marked(page)).toHaveCount(1);
    expect(await blockingViolations(page)).toEqual([]);
  });
});
