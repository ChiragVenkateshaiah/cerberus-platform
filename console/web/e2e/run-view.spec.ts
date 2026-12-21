import { expect, test, type Page } from "@playwright/test";
import { connect, newSessionWithTurn } from "./helpers";

// The run view (card 21.20n, slice 2). The run is answered by page.route, so the steps are fixed and no
// request reaches the server for them. Every list check reads the live last or first row at poll time:
// the list can re-render when a filter changes, so an id read earlier is not trusted.

const RUN_PATH = /\/api\/inv\/sessions\/[0-9a-f]{32}\/run$/;

function step(over: Record<string, unknown>) {
  return { kind: "model_call", turn: 1, name: "", status: "ok", stop_reason: "tool_use", tokens_in: 12, tokens_out: 3, timed: false, duration_ms: 0, ...over };
}

const STEPS = [
  step({}),
  step({ kind: "tool_call", name: "runs", stop_reason: "none", tokens_in: 0, tokens_out: 0 }),
  step({ turn: 2, status: "failed", stop_reason: "model_unavailable", tokens_in: 9, tokens_out: 0 }),
];

/** Answers the run request with the given steps. Each request is recorded; the server is not asked. */
async function mockRun(page: Page, steps: unknown[], truncated = false): Promise<string[]> {
  const calls: string[] = [];
  await page.route(RUN_PATH, async (route) => {
    calls.push(new URL(route.request().url()).pathname);
    const body = {
      ok: true,
      session_id: "a".repeat(32),
      model: "fake-model",
      created: 1,
      busy: false,
      turns: 2,
      total: steps.length,
      truncated,
      cost: "none",
      steps,
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return calls;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Run" });
// The rows are the options of the run list. The filter selects have option elements too, so the list is named.
const rows = (page: Page) => dialog(page).getByRole("listbox").getByRole("option");
const marked = (page: Page) => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });

/** Opens the run view by typing /run in the composer. */
async function openRunView(page: Page): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially("/run");
  await draft(page).press("Enter");
  await expect(dialog(page)).toBeVisible();
  // The first row is marked once the list has taken the focus.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

test.describe("run view", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
    await newSessionWithTurn(page, "run session");
  });

  test("open: the count, the three steps and the first marked step show, with focus in the list", async ({ page }) => {
    const calls = await mockRun(page, STEPS);
    await openRunView(page);
    await expect(dialog(page)).toContainText("3 steps in 2 turns");
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
    await expect(rows(page).first()).toContainText("1 model_call");
    await expect(rows(page).nth(1)).toContainText("no timing");
    await expect(rows(page).first()).toContainText("out 3");
    await expect(rows(page).nth(1)).toContainText("out -");
    expect(calls).toHaveLength(1);
  });

  test("ArrowDown, ArrowUp, Home and End move the mark and stop at both ends", async ({ page }) => {
    await mockRun(page, STEPS);
    await openRunView(page);
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(marked(page)).toHaveCount(1);
    await page.keyboard.press("End");
    await expect(rows(page).last()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).last()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowUp");
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
  });

  test("the status and stop reason filters narrow the steps, and no match shows the fixed text", async ({ page }) => {
    await mockRun(page, STEPS);
    await openRunView(page);
    await dialog(page).getByLabel("Status filter").selectOption("failed");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).last()).toContainText("model_unavailable");
    await dialog(page).getByLabel("Status filter").selectOption("");
    await expect(rows(page)).toHaveCount(3);
    await dialog(page).getByLabel("Stop reason filter").selectOption("none");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).last()).toContainText("tool_call runs");
    await dialog(page).getByLabel("Status filter").selectOption("not_run");
    await expect(rows(page)).toHaveCount(0);
    await expect(dialog(page)).toContainText("No step matches the filter.");
  });

  test("Escape closes the view, and focus returns to the composer", async ({ page }) => {
    await mockRun(page, STEPS);
    await openRunView(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });
});
