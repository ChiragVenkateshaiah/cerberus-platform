import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The chat screen against the
// real server with the fake model. The token is read from the throwaway HOME and never printed.

const TOKEN_FILE = join(process.env.WEB_E2E_HOME ?? "", ".cerberus", "console.token");
const BANNER = "FAKE MODEL - synthetic text only";
// Source: the scripted reply of FakeAdapter in console/cerberus_investigator/adapter.py.
const FAKE_REPLY = "This is a scripted reply from the fake model.";

// Records the page errors, the console errors and the CSP reports for one test.
function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // Cancel after the turn ended answers 409, and the browser logs that failed request. Only that one is ignored.
    if (m.location().url.endsWith("/cancel") && m.text().includes("409")) return;
    problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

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

test("connect, send, see the scripted reply and the tool blocks, cancel, keyboard only", async ({ page }) => {
  const problems = watch(page);
  await openConnect(page);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const input = page.getByLabel("Access token");
  await input.fill(token);
  await input.press("Enter");

  const log = page.getByRole("log", { name: "Timeline" });
  const draft = page.getByLabel("Message", { exact: true });
  await expect(page.getByText(BANNER)).toBeVisible();
  // The draft has focus after Connect, so the keyboard can type at once.
  await expect(draft).toBeFocused();

  await draft.pressSequentially("hello fake");
  await draft.press("Enter");
  await expect(log).toContainText("hello fake");
  // The scripted turn calls two tools, so two tool blocks exist. A block shows its name and its status.
  await expect(log.getByRole("button", { name: /^Tool runs / })).toBeVisible();
  await expect(log.getByRole("button", { name: /^Tool .* (ok|failed) / }).first()).toBeVisible();
  await expect(log).toContainText(FAKE_REPLY);
  // The server accepted the turn, so the draft is cleared.
  await expect(draft).toHaveValue("");

  // Cancel once the server has the turn number. Before that the screen shows "No turn to cancel yet.".
  await draft.pressSequentially("second turn");
  await draft.press("Enter");
  await expect(log).toContainText("second turn");
  // Cancel sends a request only while a turn number is known. The fake turn can end before the click, so no
  // request may come. When one comes, the server answer is 202 or 409. Any other status fails.
  const answered = page.waitForResponse(/\/cancel$/, { timeout: 5_000 }).catch(() => null);
  await page.getByRole("button", { name: "Cancel" }).click();
  const response = await answered;
  if (response !== null) expect([202, 409]).toContain(response.status());
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText("error: none")).toBeVisible();
  await expect(page.getByText("No turn to cancel yet.")).toHaveCount(0);

  // Keyboard only: Tab moves from the draft to Send, then to Cancel.
  await draft.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Send" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();

  expect(await cspViolations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test("the status line shows the cost, call and token meters, and they move after a turn", async ({ page }) => {
  const problems = watch(page);
  await openConnect(page);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const input = page.getByLabel("Access token");
  await input.fill(token);
  await input.press("Enter");

  const draft = page.getByLabel("Message", { exact: true });
  await expect(page.getByText(BANNER)).toBeVisible();
  // Before a turn: no estimate yet, so the token meter says there is no turn yet (B9), and the cost is the server's text.
  await expect(page.getByText("context: no turn yet")).toBeVisible();
  await expect(page.getByText("model calls 0 of 12")).toBeVisible();
  await expect(page.getByText("model cost: none (fake model)")).toBeVisible();

  await draft.pressSequentially("meters");
  await draft.press("Enter");
  // The scripted turn makes three model calls. The estimate is of the server's input, so only its shape is checked.
  await expect(page.getByText("model calls 3 of 12")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^\d+ of 12000 tokens \(estimate\) \[[#-]{10}\] \d+%/)).toBeVisible();
  expect(problems).toEqual([]);
});
