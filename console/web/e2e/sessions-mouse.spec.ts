import type { Page } from "@playwright/test";
import { connect, newSessionWithTurn } from "./helpers";
import { expect, test } from "./fixtures";

// B6 (docs/guides/m1-verification.md): a mouse click on a row of the Sessions list must open that session.
// The keyboard path is in keyboard.spec.ts. This case clicks the row itself, with no key press.
// Other workers share the server, so each case finds its own row by a random tag in the first message.

const rows = (page: Page) => page.getByRole("option");

test.describe("sessions list, mouse", () => {
  let tag = "";

  test.beforeEach(async ({ page }) => {
    tag = Math.random().toString(36).slice(2, 10);
    await connect(page);
    await newSessionWithTurn(page, `click older ${tag}`);
    await newSessionWithTurn(page, `click newer ${tag}`);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
  });

  test("a click on a row opens that session and closes the panel", async ({ page }) => {
    await rows(page).filter({ hasText: `click older ${tag}` }).click();
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
    await expect(page.getByText(`you: click older ${tag}`).first()).toBeVisible();
  });
});
