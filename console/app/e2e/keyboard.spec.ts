import type { Page } from "@playwright/test";

import { expect, expectAxeClean, isPhone, test } from "./fixtures";

// Keyboard only: Tab, Shift+Tab, Enter and Space. No mouse call after page.goto.
async function tabUntil(page: Page, matches: () => Promise<boolean>, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    if (await matches()) return;
  }
  throw new Error("the focus never reached the target");
}

const focusedName = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "";
  });

test("keyboard only: library, player, controls, chip, tool card", async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await page.goto("/");
  if (phone) {
    // The tab list is one stop (the active tab); an arrow key moves to the other tab.
    await tabUntil(page, () =>
      page.getByRole("tab", { name: "Replay" }).evaluate((n) => n === document.activeElement),
    );
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: "Windows" })).toBeFocused();
  }
  await tabUntil(page, async () => (await focusedName(page)).startsWith("w03"));
  await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", { name: "Replay of window w03" });
  await expect(heading).toBeFocused();

  // From the heading, Tab reaches All windows, then the controls in order.
  await tabUntil(page, async () => (await focusedName(page)) === "All windows");
  await page.keyboard.press("Tab");
  // Play is enabled and first in the group.
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeFocused();
  await page.keyboard.press("Tab"); // Pause is disabled: the next stop is Step
  await expect(page.getByRole("button", { name: "Step", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("thread").locator("> *")).toHaveCount(4);
  // Step turned disabled under the focus: the focus moved on, not to the page.
  await expect(page.getByRole("button", { name: "Restart" })).toBeFocused();

  // Tab to the tool card button; Space toggles it.
  await tabUntil(page, async () => (await focusedName(page)).startsWith("t1 window_overview"));
  await expect(page.getByRole("button", { name: /^t1 window_overview/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /^t1 window_overview/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  // Tab to the first chip; Enter shows the evidence.
  await tabUntil(page, async () => (await focusedName(page)) === "Show evidence t1 for number 1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Show evidence t1 for number 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("evidence").locator("td[data-hit]")).toHaveText("0.083");
  await expectAxeClean(page);

  // The evidence table scroll region is a focus stop.
  await tabUntil(page, async () =>
    page.evaluate(() => document.activeElement?.getAttribute("role") === "region"),
  );
  // The focus is visible: the browser draws an outline or ring on the focused element.
  const shown = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    return s.boxShadow !== "none" || s.outlineStyle !== "none";
  });
  expect(shown).toBe(true);
});
