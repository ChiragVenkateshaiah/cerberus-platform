import { expect, expectAxeClean, test } from "./fixtures";

test.use({ reducedMotion: "reduce" });

test("reduced motion: every item at once, Play disabled, no timer", async ({ page }) => {
  await page.goto("/#/replay/w01");
  const items = page.getByTestId("thread").locator("> *");
  await expect(items).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeDisabled();
  await expect(page.getByText("Reduced motion is on: every item is shown at once.")).toBeVisible();
  await expect(page.getByTestId("live")).toHaveText("All 4 items shown.");
  await page.waitForTimeout(1600);
  await expect(items).toHaveCount(4);
  await expectAxeClean(page);
});
