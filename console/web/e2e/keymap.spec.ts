import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect, newSessionWithTurn } from "./helpers";

// Card 21.20i. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The default key chords
// (client-core DEFAULT_KEYMAP) against the real server with the fake model. The web reads no settings file, so
// only the defaults are tested here. Idea source: common console keymap practice (no outside project code).

/** Takes the focus off the composer (the page keeps no field focused). */
async function blurComposer(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** The footer notice. The page has a second, empty status region for screen readers, so only a filled one counts. */
function notice(page: Page): Locator {
  return page.getByRole("status").filter({ hasText: /\S/ });
}

test("F1 from the page shows the help notice with the default chords", async ({ page }) => {
  await connect(page);
  await blurComposer(page);
  await page.keyboard.press("F1");
  await expect(notice(page)).toContainText("Keys: Ctrl+K palette, Ctrl+O sessions");
  await expect(page.getByLabel("Filter commands")).toHaveCount(0);
});

test("Alt+K is not a chord of the keymap, so it does not open the palette", async ({ page }) => {
  await connect(page);
  await blurComposer(page);
  await page.keyboard.press("Alt+k");
  await expect(page.getByLabel("Filter commands")).toHaveCount(0);
});

/** The number of POST requests to the server from now on. A cancel or a retry is a POST. */
function countPosts(page: Page): { count: () => number } {
  let total = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") total += 1;
  });
  return { count: () => total };
}

test("Ctrl+X in the composer cuts the selected text and sends no cancel", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill("cut me");
  await draft.focus();
  await draft.press("Control+a");
  const posts = countPosts(page);
  await draft.press("Control+x");
  await expect(draft).toHaveValue("");
  expect(posts.count()).toBe(0);
});

test("Ctrl+Y in the composer does not send the last turn again", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "first turn");
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill("typed");
  await draft.focus();
  const posts = countPosts(page);
  await draft.press("Control+y");
  await expect(draft).toHaveValue("typed");
  expect(posts.count()).toBe(0);
});

test("Ctrl+K and F1 still work from the composer", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill("keep me");
  await draft.press("F1");
  await expect(notice(page)).toContainText("Keys: Ctrl+K palette, Ctrl+O sessions");
  await draft.press("Control+k");
  await expect(page.getByLabel("Filter commands")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("keep me");
});
