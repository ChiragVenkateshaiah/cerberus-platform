import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockingViolations, connect } from "./helpers";

// The compare view (card 21.20j, slice D). The two runs are answered by page.route, so the steps are fixed and
// no request reaches the server. Every list check reads the live marked row at poll time: the list remounts when
// the changes filter changes, so a row id read earlier is not trusted.

const RUN_PATH = /\/api\/inv\/sessions\/[0-9a-f]{32}\/run$/;
const LEFT = "a".repeat(32);
const RIGHT = "b".repeat(32);
const MISSING = "c".repeat(32);

function step(over: Record<string, unknown>) {
  return { kind: "model_call", turn: 1, name: "", status: "ok", stop_reason: "tool_use", tokens_in: 12, tokens_out: 3, timed: false, duration_ms: 0, ...over };
}

/** Answers each run request by its session id. A missing id gets a 404 with server text. Each URL is recorded. */
async function mockRuns(page: Page, byId: Record<string, unknown[]>): Promise<string[]> {
  const urls: string[] = [];
  await page.route(RUN_PATH, async (route) => {
    const url = new URL(route.request().url());
    urls.push(url.pathname + url.search);
    const id = url.pathname.split("/")[4] ?? "";
    const steps = byId[id];
    if (steps === undefined) {
      const body = { ok: false, error: "not_found", text: "SERVER TEXT <b>no</b>" };
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify(body) });
      return;
    }
    const body = { ok: true, session_id: id, model: "fake-model", created: 1, busy: false, turns: 1, total: steps.length, truncated: false, cost: "none", steps };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return urls;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Compare" });
const rows = (page: Page) => dialog(page).getByRole("listbox").getByRole("option");
const marked = (page: Page): Locator => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });
const notice = (page: Page) => page.getByRole("status").filter({ hasText: /\S/ });
const toggle = (page: Page) => dialog(page).getByRole("button", { name: "Changes only (d)" });

/** Types a line in the composer and sends it. The compare is read only, so no turn starts. */
async function send(page: Page, line: string): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially(line);
  await draft(page).press("Enter");
}

const SAME = [step({}), step({ kind: "tool_call", name: "runs", stop_reason: "none", tokens_in: 0, tokens_out: 0 })];
const DIFFER = [step({}), step({ kind: "tool_call", name: "runs", stop_reason: "none", tokens_in: 0, tokens_out: 0, status: "failed" })];

test.describe("compare view", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("differing runs: the summary, the rows and the changes toggle with aria-pressed; the d key toggles too", async ({ page }) => {
    const urls = await mockRuns(page, { [LEFT]: SAME, [RIGHT]: DIFFER });
    await send(page, `/compare ${LEFT} ${RIGHT}`);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText("Differences found.");
    await expect(dialog(page)).toContainText("no timing");
    await expect(dialog(page)).toContainText("no cost");
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).last()).toContainText("status ok -> failed");
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("2 status ok -> failed");
    await expect(marked(page)).toContainText("2 status");
    await page.keyboard.press("d");
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(rows(page)).toHaveCount(2);
    await expect(marked(page)).toContainText("1 same");
    // Each run is asked once, left then right, with no query and no token in the URL.
    expect(urls).toEqual([`/api/inv/sessions/${LEFT}/run`, `/api/inv/sessions/${RIGHT}/run`]);
  });

  test("equal runs: No differences, and changes only shows the fixed line", async ({ page }) => {
    await mockRuns(page, { [LEFT]: SAME, [RIGHT]: SAME });
    await send(page, `/compare ${LEFT} ${RIGHT}`);
    await expect(dialog(page)).toContainText("No differences.");
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText("1 same");
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(0);
    await expect(dialog(page)).toContainText("No row has a change.");
  });

  test("one 404 gives the fixed sentence with no server text, and opens nothing", async ({ page }) => {
    await mockRuns(page, { [LEFT]: SAME });
    await send(page, `/compare ${LEFT} ${MISSING}`);
    await expect(notice(page)).toContainText("One of the sessions was not found. Nothing is compared.");
    await expect(notice(page)).not.toContainText("SERVER TEXT");
    await expect(dialog(page)).toBeHidden();
  });

  test("bad, short and same ids give the fixed notice, open nothing and send no request", async ({ page }) => {
    const urls = await mockRuns(page, { [LEFT]: SAME, [RIGHT]: SAME });
    await send(page, "/compare short");
    await expect(notice(page)).toContainText("The session id is not valid.");
    await send(page, `/compare ${LEFT} ${LEFT}`);
    await expect(notice(page)).toContainText("Choose two different sessions.");
    await expect(dialog(page)).toBeHidden();
    expect(urls).toEqual([]);
  });

  test("a typed id with a 12-digit run between letters opens the compare", async ({ page }) => {
    // 32 hex characters: the run of 12 digits sits between letters, so it is a valid id and must reach the id check whole.
    const withRun = "abcdef123456789012abcdefabcdefab";
    const urls = await mockRuns(page, { [withRun]: SAME, [RIGHT]: DIFFER });
    await send(page, `/compare ${withRun} ${RIGHT}`);
    await expect(dialog(page)).toContainText("Differences found.");
    expect(urls).toEqual([`/api/inv/sessions/${withRun}/run`, `/api/inv/sessions/${RIGHT}/run`]);
  });

  test("a /compare argument with a bidi character or a 12-digit run is refused and never shown raw", async ({ page }) => {
    const urls = await mockRuns(page, { [LEFT]: SAME, [RIGHT]: DIFFER });
    await send(page, `/compare ${LEFT} \u202E123456789012${RIGHT}`);
    await expect(notice(page)).toContainText("The session id is not valid.");
    await expect(notice(page)).not.toContainText("123456789012");
    await expect(notice(page)).not.toContainText("\u202E");
    await expect(dialog(page)).toBeHidden();
    expect(urls).toEqual([]);
  });

  test("the palette puts /compare in the composer; the composer keeps the focus", async ({ page }) => {
    await draft(page).focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Commands" });
    await expect(palette).toBeVisible();
    await page.getByLabel("Filter commands").fill("compare");
    await page.getByLabel("Filter commands").press("Enter");
    await expect(palette).toBeHidden();
    await expect(draft(page)).toHaveValue("/compare ");
    await expect(draft(page)).toBeFocused();
  });

  test("keys: arrows, Home and End stop at the ends; PageDown and PageUp move ten rows and clamp; Escape returns focus", async ({ page }) => {
    const twentyFive = Array.from({ length: 25 }, () => step({}));
    await mockRuns(page, { [LEFT]: twentyFive, [RIGHT]: twentyFive });
    await send(page, `/compare ${LEFT} ${RIGHT}`);
    await expect(rows(page)).toHaveCount(25);
    await expect(marked(page)).toContainText("1 same");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("1 same");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("11 same");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("21 same");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("25 same");
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("15 same");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("16 same");
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("15 same");
    await page.keyboard.press("End");
    await expect(marked(page)).toContainText("25 same");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("25 same");
    await page.keyboard.press("Home");
    await expect(marked(page)).toContainText("1 same");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("2 same");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("axe: the open compare dialog has no serious or critical violation", async ({ page }) => {
    await mockRuns(page, { [LEFT]: SAME, [RIGHT]: DIFFER });
    await send(page, `/compare ${LEFT} ${RIGHT}`);
    await expect(dialog(page)).toBeVisible();
    await expect(marked(page)).toHaveCount(1);
    expect(await blockingViolations(page)).toEqual([]);
  });
});
