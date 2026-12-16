import { expect, test, type Page } from "@playwright/test";
import { connect, mockAws, newSessionWithTurn } from "./helpers";

// ADR 0040 D2. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. With the reduced-motion preference, no CSS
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

test("replay library: no animation and no transition", async ({ page }) => {
  await page.goto("/#/replay");
  await expect(page.getByRole("button", { name: /^w08/ })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("replay player with every item and an open tool card: no animation and no transition", async ({ page }) => {
  // Under reduced motion every item shows at once, so Show all is disabled: no click on it here.
  await page.goto("/#/replay/w01");
  await expect(page.getByTestId("thread").locator("> *")).toHaveCount(4);
  await page.getByRole("button", { name: /^t1 window_overview/ }).click();
  await expect(page.getByRole("button", { name: /^t1 window_overview/ })).toHaveAttribute("aria-expanded", "true");
  expect(await runningMotion(page)).toEqual([]);
});

// Reduced motion (ADR 0040 D2): every item shows at once, the note shows, Play is disabled, and no timer runs.
test("replay under reduced motion: every item at once, Play disabled, no timer", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-16T12:00:00Z") });
  await page.goto("/#/replay/w01");
  const items = page.getByTestId("thread").locator("> *");
  await expect(items).toHaveCount(4);
  await page.clock.pauseAt(new Date("2026-12-16T13:00:00Z"));
  await expect(page.getByRole("group", { name: "Replay controls" }).getByRole("button", { name: "Play", exact: true })).toBeDisabled();
  await expect(page.getByText("Reduced motion is on: every item is shown at once.")).toBeVisible();
  await expect(page.getByTestId("live")).toHaveText("All 4 items shown.");
  await page.clock.runFor(3000);
  await expect(items).toHaveCount(4);
  expect(await runningMotion(page)).toEqual([]);
});

// The Runs screen (ADR 0040 D2): the list, a run open with its facts, and the chart with its table open.
const MOTION_RUN = "exercise-20261007T145442Z";
test("runs screen with a run open: no animation and no transition", async ({ page }) => {
  await page.goto(`/#/runs/${MOTION_RUN}`);
  await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("runs chart with its table open: no animation and no transition", async ({ page }) => {
  await page.goto("/#/runs");
  await expect(page.getByRole("figure")).toBeVisible();
  await page.getByText("Data table of the chart").click();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});

test("runs E1 window open: no animation and no transition", async ({ page }) => {
  await page.goto("/#/runs");
  await page.getByRole("button", { name: /^E1 windows \(/ }).click();
  await page.getByRole("button", { name: /^w03/ }).click();
  await expect(page.getByTestId("facts").getByText("Truth", { exact: true })).toBeVisible();
  expect(await runningMotion(page)).toEqual([]);
});
