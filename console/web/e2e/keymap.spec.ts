import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect } from "./helpers";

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
