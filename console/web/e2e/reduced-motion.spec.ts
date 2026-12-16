import { expect, test, type Page } from "@playwright/test";
import { connect, mockAws, newSessionWithTurn } from "./helpers";

// ADR 0040 D2. LOCAL ONLY (playwright.config.ts), not in CI or verify. With the reduced-motion preference, no CSS
// animation and no CSS transition runs. The scan reads the computed style of every element and of its ::before
// and ::after, on the connect view, the chat view and the open dialogs.

test.use({ reducedMotion: "reduce" });

/** Every element or pseudo-element that runs an animation or a transition now, as one line each. */
async function runningMotion(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const durations = (list: string) => list.split(",").some((d) => parseFloat(d) > 0);
    for (const el of document.querySelectorAll("*")) {
      for (const pseudo of [null, "::before", "::after"]) {
        const s = getComputedStyle(el, pseudo);
        const where = `${el.tagName}${pseudo ?? ""}`;
        if (s.animationName !== "none") out.push(`${where} animation ${s.animationName}`);
        if (durations(s.transitionDuration)) out.push(`${where} transition ${s.transitionDuration}`);
      }
    }
    return out;
  });
}

test("the browser reports the reduced-motion preference", async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
});

test("connect view: no animation and no transition", async ({ page }) => {
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("chat view with a turn: no animation and no transition on any element or button", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "motion check");
  await expect(page.getByRole("button", { name: "New session", exact: true })).toBeVisible();
  expect(await page.locator("button").count()).toBeGreaterThan(0);
  expect(await runningMotion(page)).toEqual([]);
});

test("open confirm dialog: no animation and no transition", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "motion dialog");
  await page.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("open AWS view: no animation and no transition", async ({ page }) => {
  await mockAws(page);
  await connect(page);
  await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Runs" })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("open sessions panel: no animation and no transition", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "motion sessions");
  await page.getByRole("button", { name: "Sessions", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});
