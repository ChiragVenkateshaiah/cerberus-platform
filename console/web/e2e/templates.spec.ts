import { expect, test, type Page, type Route } from "@playwright/test";
import { blockingViolations, connect, FAKE_REPLY } from "./helpers";

// Card 21.20p, slice S3. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The saved prompt
// templates on the web: the palette group, the typed "/name" line, a run-reference argument, a missing or hostile
// argument, and the keys. The real server runs the fake model. A template only fills the draft; Enter sends it.
// Idea source: OpenCode custom commands (https://github.com/anomalyco/opencode), ideas only; the code is ours.

const ALPHA = "1".repeat(32);
const ESC = "\u001b";
const RLO = "‮";
const DONE = [
  'id: 1\nevent: turn_started\ndata: {"seq":1,"type":"turn_started","turn":1,"model":"fake-model"}\n\n',
  'id: 2\nevent: turn_done\ndata: {"seq":2,"type":"turn_done","turn":1,"text":"ok","model_calls":1}\n\n',
].join("");

const draftOf = (page: Page) => page.getByLabel("Message", { exact: true });
const palette = (page: Page) => page.getByRole("dialog", { name: "Commands" });
const filterOf = (page: Page) => page.getByLabel("Filter commands");
/** The footer notice. The page has a second, empty status region, so only a filled one counts. */
const notice = (page: Page) => page.getByRole("status").filter({ hasText: /\S/ });
const log = (page: Page) => page.getByRole("log", { name: "Timeline" });

/** Counts the turn requests the page sends (POST .../turns). */
function countTurns(page: Page): { count: () => number } {
  let total = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/turns")) total += 1;
  });
  return { count: () => total };
}

/** The text of the focused palette row, read now. Empty when a row does not have the focus. */
async function focusedRow(page: Page): Promise<string> {
  return page.evaluate(() => (document.activeElement?.getAttribute("role") === "option" ? (document.activeElement.textContent ?? "") : ""));
}

/** Presses End or Home until the focused row holds the text (the first key can be lost while the list takes focus). */
async function pressUntilRow(page: Page, key: "Home" | "End", text: string): Promise<void> {
  await expect(async () => {
    await page.keyboard.press(key);
    expect(await focusedRow(page)).toContain(text);
  }).toPass({ timeout: 5000 });
}

async function openPalette(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await expect(palette(page)).toBeVisible();
}

test("the palette lists the Templates group after the built-in commands", async ({ page }) => {
  await connect(page);
  await openPalette(page);
  await expect(palette(page).getByText("Templates", { exact: true })).toBeVisible();
  const rows = await palette(page).getByRole("option").allTextContents();
  const theme = rows.findIndex((text) => text.startsWith("/theme"));
  expect(theme).toBeGreaterThanOrEqual(0);
  expect(rows[theme + 1]).toMatch(/^\/last-run /);
  expect(rows.at(-1)).toMatch(/^\/cost-recent /);
  // A template row shows its argument hint, as a command row does.
  await expect(palette(page).getByRole("option", { name: /^\/why-failed @run:<id>\[#n\]/ })).toBeVisible();
});

test("the Templates group filters by name, and no group shows for a query with no template", async ({ page }) => {
  await connect(page);
  await openPalette(page);
  await filterOf(page).fill("slo");
  await expect(palette(page).getByRole("option", { name: /^\/slo-dq/ })).toBeVisible();
  await expect(palette(page).getByText("Templates", { exact: true })).toBeVisible();
  await filterOf(page).fill("zebra");
  await expect(palette(page).getByText("Templates", { exact: true })).toHaveCount(0);
});

test("/last-run in the draft fills it, sends nothing, and Enter sends the filled text", async ({ page }) => {
  const turns = countTurns(page);
  await connect(page);
  await draftOf(page).fill("/last-run");
  await draftOf(page).press("Enter");
  await expect(draftOf(page)).toHaveValue(/^Use the runs tool to find the latest recorded run\./);
  await expect(draftOf(page)).toBeFocused();
  expect(turns.count()).toBe(0);
  await draftOf(page).press("Enter");
  await expect(log(page)).toContainText(FAKE_REPLY, { timeout: 15_000 });
  expect(turns.count()).toBe(1);
});

test("a run-reference template fills the reference, and the sent message shows its ref chip", async ({ page }) => {
  await page.route(/\/api\/inv\/sessions\/[^/]+\/turns$/, async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = { ok: true, turn: 1, refs: [{ ref: `${ALPHA}#2`, line: "step two of the Alpha run" }] };
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.route(/\/api\/inv\/sessions\/[^/]+\/events$/, async (route: Route) => {
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: DONE });
  });
  await connect(page);
  await draftOf(page).fill(`/why-failed @run:${ALPHA}#2`);
  await draftOf(page).press("Enter");
  await expect(draftOf(page)).toHaveValue(new RegExp(`^Use the run tool on @run:${ALPHA}#2\\. `));
  await draftOf(page).press("Enter");
  await expect(log(page).getByRole("list", { name: "Evidence refs" })).toBeVisible();
  await expect(log(page)).toContainText("step two of the Alpha run");
});

test("a template with a missing argument shows its usage notice, and sends no request", async ({ page }) => {
  const turns = countTurns(page);
  await connect(page);
  await draftOf(page).fill("/why-failed");
  await draftOf(page).press("Enter");
  await expect(notice(page)).toContainText("/why-failed takes 1 argument");
  await expect(draftOf(page)).toHaveValue("/why-failed");
  expect(turns.count()).toBe(0);
});

test("a hostile argument stays text: the notice is fixed, and no escape or bidi text is shown", async ({ page }) => {
  const turns = countTurns(page);
  await connect(page);
  await draftOf(page).fill(`/why-failed ${ESC}${RLO}evil${"x".repeat(2_000)}`);
  await draftOf(page).press("Enter");
  await expect(notice(page)).toContainText("must be one complete reference");
  const text = await page.evaluate(() => document.body.textContent ?? "");
  expect(text).not.toContain(ESC);
  expect(text).not.toContain(RLO);
  expect(turns.count()).toBe(0);
});

test("Enter on a template with an argument puts /name in the draft, and Enter on a plain one fills it", async ({ page }) => {
  await connect(page);
  await openPalette(page);
  await filterOf(page).fill("why-failed");
  await filterOf(page).press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(draftOf(page)).toHaveValue("/why-failed ");
  await expect(draftOf(page)).toBeFocused();
  await draftOf(page).fill("");
  await openPalette(page);
  await filterOf(page).fill("summarise");
  await filterOf(page).press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(draftOf(page)).toHaveValue(/^Summarise this session in five lines/);
  await expect(draftOf(page)).toBeFocused();
});

test("keyboard: Down, Home and End move over the templates, with live reads", async ({ page }) => {
  await connect(page);
  await openPalette(page);
  await filterOf(page).press("ArrowDown");
  await expect.poll(() => focusedRow(page)).toContain("/model");
  await pressUntilRow(page, "End", "/cost-recent");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => focusedRow(page)).toContain("/cost-recent");
  await pressUntilRow(page, "Home", "/model");
});

test("keyboard: Escape closes the palette, and focus returns to the composer", async ({ page }) => {
  await connect(page);
  await draftOf(page).press("Control+k");
  await expect(palette(page)).toBeVisible();
  await filterOf(page).fill("last-run");
  await page.keyboard.press("Escape");
  await expect(filterOf(page)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(draftOf(page)).toBeFocused();
});

test("/templates opens the palette with the Templates group", async ({ page }) => {
  await connect(page);
  await draftOf(page).fill("/templates");
  await draftOf(page).press("Enter");
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByText("Templates", { exact: true })).toBeVisible();
});

test("the open palette with the Templates group has no serious axe violation", async ({ page }) => {
  await connect(page);
  await openPalette(page);
  await expect(palette(page).getByText("Templates", { exact: true })).toBeVisible();
  expect(await blockingViolations(page)).toEqual([]);
});
