import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect, FAKE_REPLY, turn } from "./helpers";

// Card 21.20t, web side. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. Chromium only.
// The leader key Ctrl+L and its hint, against the real server with the fake model. The rules are the same as the
// terminal client (console/tui/src/leader.test.tsx): the hint shows only while armed, a key after the leader is
// swallowed, an unknown key runs nothing, a layer blocks the leader, and the focus goes back when the leader ends.

const HINT = "Leader keys";
const HINT_EXPORT = "e  save this session as text";

function hint(page: Page): Locator {
  return page.getByRole("dialog", { name: HINT });
}

function draft(page: Page): Locator {
  return page.getByLabel("Message", { exact: true });
}

/** The footer notice. The page has a second, empty status region for screen readers, so only a filled one counts. */
function notice(page: Page): Locator {
  return page.getByRole("status").filter({ hasText: /\S/ });
}

/** The number of POST requests to the server from now on. A cancel, a send or a retry is a POST. */
function countPosts(page: Page): { count: () => number } {
  let total = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") total += 1;
  });
  return { count: () => total };
}

test("Ctrl+L shows the hint, takes the focus and types nothing; Escape closes it and returns the focus", async ({ page }) => {
  await connect(page);
  await draft(page).focus();
  await page.keyboard.press("Control+l");
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toBeFocused();
  await expect(hint(page)).toContainText(HINT_EXPORT);
  // 1 s, not the default 5 s: the hint must close at once, not when the 2 s timer ends it.
  await page.keyboard.press("Escape");
  await expect(hint(page)).toHaveCount(0, { timeout: 1000 });
  await expect(draft(page)).toBeFocused({ timeout: 1000 });
  await expect(draft(page)).toHaveValue("");
});

test("each leader key runs its action", async ({ page }) => {
  await connect(page);
  await draft(page).focus();

  await page.keyboard.press("Control+l");
  await page.keyboard.press("p");
  await expect(page.getByLabel("Filter commands")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Filter commands")).toHaveCount(0);

  await page.keyboard.press("Control+l");
  await page.keyboard.press("h");
  await expect(notice(page)).toContainText("Keys: Ctrl+K palette");

  await page.keyboard.press("Control+l");
  await page.keyboard.press("s");
  await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);

  // Cancel with no turn is silent and sends nothing, so this step checks only that the hint closes and no request
  // goes out. The cancel of a running turn is not run here (no running-turn fixture in this spec).
  const posts = countPosts(page);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("x");
  await expect(hint(page)).toHaveCount(0);
  expect(posts.count()).toBe(0);

  await page.keyboard.press("Control+l");
  await page.keyboard.press("e");
  await expect(notice(page)).toContainText("There is no session to export.");

  await page.keyboard.press("Control+l");
  await page.keyboard.press("r");
  await expect(notice(page)).toContainText("No message to send again.");
});

test("the tab keys open a tab and move between tabs", async ({ page }) => {
  await connect(page);
  await draft(page).focus();
  const before = await page.getByRole("tab").count();
  await page.keyboard.press("Control+l");
  await page.keyboard.press("t");
  await expect(page.getByRole("tab")).toHaveCount(before + 1);
  const shown = () => page.locator('[role="tab"][aria-selected="true"]').textContent();
  const start = await shown();
  await page.keyboard.press("Control+l");
  await page.keyboard.press("j");
  await expect.poll(shown).not.toBe(start);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("k");
  await expect.poll(shown).toBe(start);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("w");
  await expect(page.getByRole("tab")).toHaveCount(before);
});

test("n starts a new session, so the timeline loses the turn", async ({ page }) => {
  await connect(page);
  await turn(page, "first turn");
  await expect(page.getByRole("log", { name: "Timeline" })).toContainText(FAKE_REPLY);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("n");
  await expect(page.getByRole("log", { name: "Timeline" })).not.toContainText(FAKE_REPLY);
});

test("an unknown key closes the hint, is not typed and runs nothing", async ({ page }) => {
  await connect(page);
  await draft(page).fill("keep");
  await draft(page).focus();
  const posts = countPosts(page);
  await page.keyboard.press("Control+l");
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press("z");
  await expect(hint(page)).toHaveCount(0, { timeout: 1000 });
  await expect(draft(page)).toHaveValue("keep");
  await expect(page.getByLabel("Filter commands")).toHaveCount(0);
  // Nothing ran: no notice, no request.
  await expect(notice(page)).toHaveCount(0);
  expect(posts.count()).toBe(0);
});

test("Enter after the leader does not send the draft", async ({ page }) => {
  await connect(page);
  await draft(page).fill("hello");
  await draft(page).focus();
  const posts = countPosts(page);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("Enter");
  await expect(hint(page)).toHaveCount(0, { timeout: 1000 });
  await expect(draft(page)).toHaveValue("hello");
  expect(posts.count()).toBe(0);
});

test("the leader does nothing while the palette is open", async ({ page }) => {
  await connect(page);
  await draft(page).focus();
  await page.keyboard.press("Control+k");
  await expect(page.getByLabel("Filter commands")).toBeFocused();
  await page.keyboard.press("Control+l");
  await expect(hint(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Filter commands")).toHaveCount(0);
});

test("the hint ends after the timeout and the focus comes back", async ({ page }) => {
  await connect(page);
  await draft(page).focus();
  await page.keyboard.press("Control+l");
  await expect(hint(page)).toBeVisible();
  // LEADER_TIMEOUT_MS is 2 s in client-core. The check waits up to 4 s.
  await expect(hint(page)).toHaveCount(0, { timeout: 4000 });
  await expect(draft(page)).toBeFocused();
});
