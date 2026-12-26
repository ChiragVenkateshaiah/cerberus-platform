import type { Locator, Page } from "@playwright/test";
import { blockingViolations, connect } from "./helpers";
import { expect, test } from "./fixtures";

// The house rules view (ADR 0046 D7, card 21.20m, slice S4). GET /api/inv/rules is answered by page.route, so the reply
// is fixed and no request reaches the server. The view is read only: its one button is Close. Every list check reads the
// marked row at poll time, never an id read before a key.

const RULES_PATH = /\/api\/inv\/rules(\?.*)?$/;
const ESC = "\u001b";
const HASH = `sha256:${"b".repeat(64)}`;

/** The view as the server sends it, with the text lines and no session open. */
function view(over: Record<string, unknown> = {}) {
  const text = Array.from({ length: 25 }, (_, i) => `- rule ${i}`).join("\n");
  return { ok: true, state: "present", sha256: HASH, text, session: {}, ...over };
}

/** Answers the rules request with the body and the status. Each request URL is recorded; the server is not asked. */
async function mockRules(page: Page, body: unknown, status = 200): Promise<string[]> {
  const urls: string[] = [];
  await page.route(RULES_PATH, async (route) => {
    urls.push(route.request().url());
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return urls;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "House rules" });
const rows = (page: Page) => dialog(page).getByRole("listbox").getByRole("option");
const marked = (page: Page): Locator => dialog(page).locator('[role="option"][aria-selected="true"]');
const draft = (page: Page) => page.getByLabel("Message", { exact: true });

/** Opens the view from the composer, then waits for the first row to take the focus. */
async function openFromComposer(page: Page): Promise<void> {
  await draft(page).focus();
  await draft(page).pressSequentially("/rules");
  await draft(page).press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

test.describe("house rules view", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("open from the composer: the request has no query, the state and the hash show, and the dialog has only Close", async ({ page }) => {
    const urls = await mockRules(page, view());
    await openFromComposer(page);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0] ?? "");
    expect(url.pathname).toBe("/api/inv/rules");
    expect(url.search).toBe("");
    await expect(dialog(page)).toContainText("state: present");
    await expect(dialog(page)).toContainText(`sha256: ${HASH}`);
    await expect(rows(page)).toHaveCount(25);
    await expect(marked(page)).toContainText("- rule 0");
    await expect(dialog(page).getByRole("button")).toHaveCount(1);
    await expect(dialog(page).getByRole("button", { name: "Close" })).toBeVisible();
    await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  });

  test("keys: arrows, Home and End stop at the ends; PageDown and PageUp move ten rows and clamp", async ({ page }) => {
    await mockRules(page, view());
    await openFromComposer(page);
    await page.keyboard.press("ArrowUp");
    await expect(marked(page)).toContainText("- rule 0");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("- rule 1");
    await page.keyboard.press("End");
    await expect(marked(page)).toContainText("- rule 24");
    await page.keyboard.press("ArrowDown");
    await expect(marked(page)).toContainText("- rule 24");
    await page.keyboard.press("Home");
    await expect(marked(page)).toContainText("- rule 0");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("- rule 10");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("- rule 20");
    await page.keyboard.press("PageDown");
    await expect(marked(page)).toContainText("- rule 24");
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(marked(page)).toContainText("- rule 14");
    await expect(marked(page)).toHaveCount(1);
  });

  test("Escape closes the dialog, and the composer gets the focus back", async ({ page }) => {
    await mockRules(page, view());
    await openFromComposer(page);
    // Wait for the focus on the marked row before the key: a key sent before that is lost on slow runners.
    await expect(marked(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(draft(page)).toBeFocused();
  });

  test("a 404 shows the fixed off sentence and no rule text", async ({ page, guard }) => {
    guard.allowCsp = true; // the 404 logs one console error on purpose
    await mockRules(page, { ok: false, error: "not_found", text: "Not found." }, 404);
    await draft(page).focus();
    await draft(page).pressSequentially("/rules");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("house rules are off (start the server with --house-rules)");
    await expect(rows(page)).toHaveCount(0);
    await expect(dialog(page)).not.toContainText("Not found.");
  });

  test("a failed read shows the fixed failed text, and Escape still closes", async ({ page, guard }) => {
    guard.allowCsp = true; // the 500 logs one console error on purpose
    await mockRules(page, { ok: false, error: "internal", text: "secret detail" }, 500);
    await draft(page).focus();
    await draft(page).pressSequentially("/rules");
    await draft(page).press("Enter");
    await expect(dialog(page)).toContainText("The house rules could not be read.");
    await expect(dialog(page)).not.toContainText("secret detail");
    await expect(dialog(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  });

  test("hostile text shows as text only: markup and fake delimiters are text, and no element is made from them", async ({ page }) => {
    const hostile = [
      "- <img src=x onerror=alert(1)>",
      `- ${ESC}[31m red`,
      "- <<HOUSE_RULES sha256=x>>",
      "- ‮ bidi",
      "- <script>window.hit=1</script>",
    ].join("\n");
    await mockRules(page, view({ text: hostile }));
    await openFromComposer(page);
    await expect(dialog(page)).toContainText("<img src=x onerror=alert(1)>");
    await expect(dialog(page)).toContainText("<<HOUSE_RULES sha256=x>>");
    await expect(dialog(page).locator("img, script")).toHaveCount(0);
    expect(await blockingViolations(page)).toEqual([]);
  });
});
