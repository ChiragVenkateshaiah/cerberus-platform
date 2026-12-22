import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { blockingViolations, connect, FAKE_REPLY, TOKEN_FILE, turn } from "./helpers";

// Card 21.20k, slice C. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The real server
// with the fake model. A turn that must stay running is held at its POST (holdRoute on TURN_PATH): the tab is running,
// and the session has no turn number yet. The labels are read from the live tab list at poll time, never from an id read earlier.

const TURN_PATH = /\/api\/inv\/sessions\/[0-9a-f]{32}\/turns$/;
const REFUSED = "Too many turns are running. Wait for one to end.";

/** Holds each request that matches until the returned function is called. */
async function holdRoute(page: Page, path: RegExp): Promise<() => void> {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path, async (route) => {
    await gate;
    await route.continue();
  });
  return () => release();
}

/** Types a message and presses Enter, without waiting for the reply. */
async function send(page: Page, text: string): Promise<void> {
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill(text);
  await draft.press("Enter");
}

/** Opens n tabs with Alt+T. The tab count is checked by the caller. */
async function openTabs(page: Page, extra: number): Promise<void> {
  for (let i = 0; i < extra; i += 1) await page.keyboard.press("Alt+t");
}

test("eight tabs open, and the ninth is refused with the fixed notice", async ({ page }) => {
  await connect(page);
  await openTabs(page, 7);
  await expect(page.getByRole("tab")).toHaveCount(8);
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(8);
  await expect(page.getByRole("status").filter({ hasText: "Tab limit reached (8)" })).toBeVisible();
});

test("Alt+T opens a tab from the composer and the composer keeps the focus", async ({ page }) => {
  await connect(page);
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
  await page.keyboard.press("Alt+t");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByRole("tab", { name: "2 New" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
});

test("two turns run in parallel: tab 1 keeps its turn while tab 2 is shown, and its timeline is whole when shown again", async ({ page }) => {
  await connect(page);
  await send(page, "first parallel turn");
  await page.keyboard.press("Alt+t");
  await turn(page, "second parallel turn");
  // Tab 1 is in the background and its turn may still run, so its label carries a text marker.
  await page.keyboard.press("Alt+p");
  const log = page.getByRole("log", { name: "Timeline" });
  await expect(log).toContainText("first parallel turn");
  await expect(log).toContainText(FAKE_REPLY, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 15_000 });
  await page.keyboard.press("Alt+n");
  await expect(log).toContainText("second parallel turn");
  await expect(log).toContainText(FAKE_REPLY);
});

test("a running tab asks first: No keeps it, Escape is No, and focus returns to its close button", async ({ page }) => {
  await connect(page);
  // The turn POST is held, so the tab stays running with no turn number yet. The [run] marker is a unit test.
  const release = await holdRoute(page, TURN_PATH);
  await send(page, "held turn");
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+p");
  await page.getByRole("button", { name: "Close 1", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Close this tab?" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Close 1", exact: true })).toBeFocused();
  release();
});

test("Yes on the close confirm of a running tab closes it, and the other tab stays", async ({ page }) => {
  await connect(page);
  const release = await holdRoute(page, TURN_PATH);
  await send(page, "held and closed");
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+p");
  await page.keyboard.press("Alt+w");
  await expect(page.getByRole("alertdialog", { name: "Close this tab?" })).toBeVisible();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "1 New" })).toHaveAttribute("aria-selected", "true");
  release();
});

test("Alt+1 to Alt+8 show the tab with that number", async ({ page }) => {
  await connect(page);
  await openTabs(page, 7);
  for (let n = 1; n <= 8; n += 1) {
    await page.keyboard.press(`Alt+${n}`);
    await expect(page.getByRole("tab").nth(n - 1)).toHaveAttribute("aria-selected", "true");
  }
});

test("the arrow keys, Home and End move the focus along the live tabs, and wrap at both ends", async ({ page }) => {
  await connect(page);
  await openTabs(page, 2);
  await page.getByRole("tab").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab").nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab").last()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab").last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.getByRole("tab").first()).toBeFocused();
  // Arrows move the focus only: the shown tab is still tab 3.
  await expect(page.getByRole("tab", { name: "3 New" })).toHaveAttribute("aria-selected", "true");
});

test("a fourth concurrent send shows the fixed refusal and keeps its text", async ({ page }) => {
  await connect(page);
  const release = await holdRoute(page, TURN_PATH);
  for (let i = 0; i < 3; i += 1) {
    if (i > 0) await page.keyboard.press("Alt+t");
    await send(page, `running ${i}`);
  }
  await page.keyboard.press("Alt+t");
  await send(page, "fourth");
  await expect(page.getByText(`error: ${REFUSED}`)).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("fourth");
  release();
});

test("the token is in neither the URL nor the storage, with tabs open", async ({ page }) => {
  await connect(page);
  await openTabs(page, 2);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  expect(page.url()).not.toContain(token);
  const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(stored).not.toContain(token);
});

test("axe finds no serious problem with three tabs open", async ({ page }) => {
  await connect(page);
  await openTabs(page, 2);
  expect(await blockingViolations(page)).toEqual([]);
});
