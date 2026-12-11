import { expect, expectAxeClean, isPhone, openWindow, test } from "./fixtures";

test("hero to player: the library, the badge, the player and the evidence", async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Cerberus Console" })).toBeVisible();
  await expect(page.getByTestId("data-badge")).toHaveText("Synthetic data, recorded");

  // No window selected: the library and, in the main pane, the hero.
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await expect(page.getByRole("heading", { name: "Incident library (synthetic)" })).toBeVisible();
  for (let n = 1; n <= 8; n++) {
    await expect(page.getByRole("button", { name: new RegExp(`^w0${n}`) })).toBeVisible();
  }
  await expectAxeClean(page);

  if (phone) await page.getByRole("tab", { name: "Replay" }).click();
  const hero = page.getByRole("button", { name: "Replay a real outage" });
  await expect(hero).toBeVisible();
  await expectAxeClean(page);
  await hero.click();

  const heading = page.getByRole("heading", { name: "Replay of window w01" });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/#\/replay\/w01$/);
  await expect(page.getByTestId("thread").locator("> *")).toHaveCount(1);

  // Step through to the answer.
  const step = page.getByRole("button", { name: "Step", exact: true });
  await step.click();
  await step.click();
  await step.click();
  await expect(page.getByTestId("thread").locator("> *")).toHaveCount(4);
  await expect(step).toBeDisabled();
  await expect(page.getByTestId("live")).toHaveText("Answer: a finding on issuer p07.");

  // A chip shows the cited row and column; the table keeps its scopes.
  const chip = page.getByRole("button", { name: "Show evidence t1 for number 1" });
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const evidence = page.getByTestId("evidence");
  await expect(evidence.locator("th[scope=col][data-hit]")).toHaveText("reject_rate");
  await expect(evidence.locator("td[data-hit]")).toHaveText("0.064");
  await expect(evidence.locator("th[scope=row]")).toHaveCount(8);
  await expectAxeClean(page);

  // A tool card opens and closes.
  const card = page.getByRole("button", { name: /^t1 window_overview/ });
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  await expectAxeClean(page);

  // The synthetic and fictional labels are on screen.
  await expect(page.getByText("frozen synthetic sample", { exact: false }).first()).toBeVisible();

  // Back to the library.
  await page.getByRole("button", { name: "All windows" }).click();
  await expect(page).toHaveURL(/#\/replay$/);
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await expect(page.getByRole("heading", { name: "Incident library (synthetic)" })).toBeVisible();
});

test("no sideways page scroll", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Replay a real outage" }).click();
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByRole("button", { name: "Show evidence t1 for number 1" }).click();
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
});

test("the unsupported number and issuer of w07 and w08, the stopped notice of w04", async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await page.goto("/");
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await openWindow(page, "w07");
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.locator("[data-unsupported]")).toHaveText("unsupported, no tool evidence");
  await expectAxeClean(page);

  await page.getByRole("button", { name: "All windows" }).click();
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await openWindow(page, "w08");
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByTestId("thread")).toContainText("p99 (unsupported, no tool evidence)");

  await page.getByRole("button", { name: "All windows" }).click();
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await openWindow(page, "w04");
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByRole("group", { name: "Stopped window" })).toContainText("input cap");
  await expectAxeClean(page);
});

test("Play reveals items on a timer and Pause stops it", async ({ page }) => {
  await page.goto("/#/replay/w01");
  const items = page.getByTestId("thread").locator("> *");
  await expect(items).toHaveCount(1);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(items).toHaveCount(2);
  await expect(items).toHaveCount(3, { timeout: 3000 });
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("live")).toHaveText("Paused.");
  const n = await items.count();
  await page.waitForTimeout(1800);
  await expect(items).toHaveCount(n);
});
