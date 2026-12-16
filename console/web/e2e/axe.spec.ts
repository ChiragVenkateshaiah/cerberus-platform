import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connect, mockAws, newSessionWithTurn, withExtraModels } from "./helpers";

// ADR 0040 D2. LOCAL ONLY (playwright.config.ts), not in CI or verify. The axe scan of the connect view, the
// chat view and each dialog or panel open, at a desktop width and a phone width. The gate is 0 serious and 0
// critical violations. No rule is disabled. Each fixed name of a control is checked by its own rule.

const VIEWPORTS = [
  { name: "desktop 1280", width: 1280, height: 800 },
  { name: "phone 390", width: 390, height: 844 },
];

/** The serious and critical violations of the page, as one line each. An empty list passes. */
async function blockingViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.nodes.length} node(s)`);
}

for (const viewport of VIEWPORTS) {
  test.describe(`axe at ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test("connect view has no serious or critical violation", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("chat view with a turn has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe check");
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("delete confirm open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe delete");
      await page.getByRole("button", { name: "Delete session", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("live status confirm open has no serious or critical violation", async ({ page }) => {
      await mockAws(page);
      await connect(page);
      await page.getByRole("button", { name: "Status", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("sessions panel open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe sessions");
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("AWS view open has no serious or critical violation", async ({ page }) => {
      await mockAws(page);
      await connect(page);
      await page.getByRole("button", { name: "Runs", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Runs" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("model select open has no serious or critical violation", async ({ page }) => {
      await withExtraModels(page);
      await connect(page);
      await page.getByRole("button", { name: /^Model/ }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("option").first()).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });
  });
}
