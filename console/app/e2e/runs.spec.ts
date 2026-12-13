import { readFileSync } from "node:fs";
import path from "node:path";

import type { Page } from "@playwright/test";

import { expect, expectAxeClean, test } from "./fixtures";

const ONE = "exercise-20261007T145442Z";

// The recorded data, as the server loads it, to know the counts without hard-coding them.
const doc = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../../observability/showcase/explorer.json"), "utf8"),
) as { runs: { family: string }[]; replay: { windows: unknown[] } };
const SCALE = doc.runs.filter((r) => r.family === "scale").length;
const LAUNCH = doc.runs.filter((r) => r.family === "launch").length;
const E1 = doc.replay.windows.length;

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

test("journey: library to a run, the facts, the chart and the three tabs", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Console sections" });
  await expect(nav.getByRole("button", { name: "Replay" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Runs" }).click();
  await expect(page).toHaveURL(/#\/runs$/);
  await expect(page.getByRole("heading", { name: "Run explorer" })).toBeVisible();
  await expect(page).toHaveTitle("Runs - Cerberus Console");

  // Scale runs first, with the empty facts state, the chart and its data table.
  await expect(page.getByRole("tab", { name: `Scale runs (${SCALE})` })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("list", { name: "Scale runs list" }).getByRole("button")).toHaveCount(SCALE);
  await expect(page.getByText("Select a run in the list to see its facts.")).toBeVisible();
  const chart = page.getByTestId("scale-chart");
  await expect(chart.getByRole("img", { name: /Bar chart of run time/ })).toBeVisible();
  await expect(chart.locator("svg")).toHaveCount(SCALE);
  await chart.getByText("Data table of the chart").click();
  await expect(chart.getByRole("table")).toBeVisible();
  await expectAxeClean(page);

  // Select a run: the heading takes focus, every figure shows its source, cost is an estimate.
  await page.getByRole("button", { name: new RegExp(`^${ONE}`) }).click();
  await expect(page).toHaveURL(new RegExp(`#/runs/${ONE}$`));
  const facts = page.getByTestId("facts");
  await expect(facts.getByRole("heading", { name: ONE })).toBeFocused();
  await expect(facts.getByText("Checks", { exact: true })).toBeVisible();
  await expect(facts.getByText("recorded run of synthetic data", { exact: true })).toBeVisible();
  await expect(facts.locator("dt", { hasText: /^Cost$/ }).locator("..")).toContainText("(estimated)");
  await expect(facts.locator("dt", { hasText: /^Cost$/ }).locator("..")).toContainText("Source: run detail");
  await expect(facts).toContainText("Source: observability/scale/runs/");
  await expect(facts).toContainText("Illustrative values / synthetic.");
  await expectAxeClean(page);

  // Launch Day: note about missing fields; facts of a launch run.
  await page.getByRole("tab", { name: `Launch Day (${LAUNCH})` }).click();
  await expect(page).toHaveURL(/#\/runs$/);
  await expect(page.getByText(/no end time, run time or cost/)).toBeVisible();
  await expect(page.getByTestId("scale-chart")).toHaveCount(0);
  await page.getByRole("list", { name: "Launch Day list" }).getByRole("button").first().click();
  await expect(page.getByTestId("facts")).toContainText("Source: observability/launch/runs/");
  await expectAxeClean(page);

  // E1 windows: the facts and the way to the replay.
  await page.getByRole("tab", { name: `E1 windows (${E1})` }).click();
  await page.getByRole("button", { name: /^w03/ }).click();
  await expect(page.getByTestId("facts").getByText("Truth", { exact: true })).toBeVisible();
  await expect(page.getByTestId("facts")).toContainText("Source: agents/triage/frozen/records/w03.json");
  await expectAxeClean(page);
  await page.getByRole("button", { name: "Open replay" }).click();
  await expect(page).toHaveURL(/#\/replay\/w03$/);
  await expect(page.getByRole("heading", { name: "Replay of window w03" })).toBeVisible();
});

test("a run in the hash opens with its group; an unknown id shows a notice and no facts", async ({ page }) => {
  await page.goto(`/#/runs/${ONE}`);
  await expect(page.getByRole("tab", { name: /^Scale runs/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("facts").getByRole("heading", { name: ONE })).toBeVisible();
  await page.goto("/#/runs/not-a-real-run");
  await expect(page.getByText("That run is not in the loaded list.")).toBeVisible();
  await expect(page.getByTestId("facts")).toHaveCount(0);
});

// Chromium's own accessibility tree (Playwright's name matching does not see what a <wbr> adds).
test("the break points in a run id add nothing to its accessible name", async ({ page }) => {
  await page.goto(`/#/runs/${ONE}`);
  await expect(page.getByTestId("facts").getByRole("heading", { name: ONE })).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const names = (role: string) => nodes.filter((n) => n.role?.value === role).map((n) => String(n.name?.value));
  expect(names("heading")).toContain(ONE);
  expect(names("button").filter((n) => n.startsWith(`${ONE} `))).toHaveLength(1);
});

test("no sideways page scroll with a run open", async ({ page }) => {
  await page.goto(`/#/runs/${ONE}`);
  await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
  await noSidewaysScroll(page);
  await page.getByText("Data table of the chart").click();
  await noSidewaysScroll(page);
  await page.getByRole("tab", { name: /^E1 windows/ }).click();
  await page.getByRole("button", { name: /^w07/ }).click();
  await expect(page.getByTestId("facts").getByText("Truth", { exact: true })).toBeVisible();
  await noSidewaysScroll(page);
});

test("keyboard only: nav, group tabs, list, facts", async ({ page }) => {
  await page.goto("/#/replay");
  await expect(page.getByRole("button", { name: "Replay a real outage" })).toBeVisible();
  const runsNav = page.getByRole("navigation", { name: "Console sections" }).getByRole("button", { name: "Runs" });
  for (let i = 0; i < 10 && !(await runsNav.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(runsNav).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/runs$/);

  // The tab list is one stop; arrow keys move between the groups.
  const scaleTab = page.getByRole("tab", { name: /^Scale runs/ });
  for (let i = 0; i < 10 && !(await scaleTab.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(scaleTab).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^Launch Day/ })).toBeFocused();
  await expect(page.getByRole("tab", { name: /^Launch Day/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(scaleTab).toHaveAttribute("aria-selected", "true");

  // Tab into the list, choose the first run with Enter, then Space on the next one.
  const first = page.getByRole("list", { name: "Scale runs list" }).getByRole("button").first();
  for (let i = 0; i < 5 && !(await first.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab"); // the first stop can be the tab panel itself
  }
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("facts").getByRole("heading").first()).toBeFocused();
  await expectAxeClean(page);

  // The chart's table opens with the keyboard.
  const summary = page.getByText("Data table of the chart");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("scale-chart").getByRole("table")).toBeVisible();
});

test("reduced motion: the screen works and the CSP stays clean", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/#/runs/${ONE}`);
  await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
  const anim = await page.evaluate(() =>
    [...document.querySelectorAll("#root *")].filter((n) => {
      const s = getComputedStyle(n);
      return s.animationName !== "none" && s.animationDuration !== "0s";
    }).length,
  );
  expect(anim).toBe(0);
  await expectAxeClean(page);
});

test("the chart is plain inline SVG: no script, image or external request", async ({ page }) => {
  await page.goto("/#/runs");
  await expect(page.getByTestId("scale-chart")).toBeVisible();
  const counts = await page.evaluate(() => ({
    scripts: document.querySelectorAll("#root script, #root img, #root iframe, #root a, #root image").length,
    handlers: document.querySelectorAll("#root [onerror], #root [onclick], #root [onload], #root [href], #root [src]").length,
  }));
  expect(counts).toEqual({ scripts: 0, handlers: 0 });
});

// The hostile corpus in every text slot of a run, served through the real page.
const hostile = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../src/test/hostile.json"), "utf8"),
) as string[];
const picks = hostile.filter((s) => s.trim() !== "" && s.length < 200 && !s.includes("\x00"));
const MARKUP = ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "[x](javascript:alert(1))", "' OR 1=1--"];

test("hostile strings in every text slot of a run show as text only", async ({ page }) => {
  const bad = picks.join(" ~ ");
  const run = {
    id: "x-run",
    family: "scale",
    kind: bad,
    status: bad,
    start: bad,
    end: bad,
    size_events: 1000,
    run_seconds: 10,
    events_per_second: 100,
    cost_usd: 0.01,
    cost_estimated: true,
    dq: { passed: true, errors: 0, warnings: 0 },
    steps: [{ state: bad, seconds: 1 }],
  };
  await page.route("**/api/runs", (route) =>
    route.fulfill({
      json: {
        ok: true,
        labels: { run: "recorded run of synthetic data", replay: "synthetic", persona: "(fictional)" },
        runs: [run],
        replay: { source_label: "frozen synthetic sample", windows: [] },
      },
    }),
  );
  await page.route("**/api/runs/x-run", (route) =>
    route.fulfill({
      json: {
        ok: true,
        id: "x-run",
        detail: {
          facts: [{ label: bad, value: bad, unit: bad }],
          checks: [{ name: bad, status: bad }],
        },
      },
    }),
  );
  await page.goto("/#/runs/x-run");
  const facts = page.getByTestId("facts");
  await expect(facts.getByText("Checks", { exact: true })).toBeVisible();
  for (const m of MARKUP) await expect(facts).toContainText(m, { useInnerText: false });
  const injected = await page.evaluate(
    () => document.querySelectorAll("#root script, #root img, #root iframe, #root a").length,
  );
  expect(injected).toBe(0);
  const handlers = await page.evaluate(
    () => document.querySelectorAll("#root [onerror], #root [onclick], #root [onload], #root [href], #root [src]").length,
  );
  expect(handlers).toBe(0);
  await expectAxeClean(page);
  await noSidewaysScroll(page);
});

test("a source path shows only if /api/runs lists it in generated_from", async ({ page }) => {
  await page.route("**/api/runs", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { generated_from: { path: string }[] };
    body.generated_from = body.generated_from.filter((g) => !g.path.startsWith("observability/scale/"));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto("/#/runs");
  await page.getByRole("button", { name: new RegExp(`^${ONE}`) }).click();
  const facts = page.getByTestId("facts");
  await expect(facts.getByText("Checks", { exact: true })).toBeVisible();
  await expect(facts).toContainText("Illustrative values / synthetic.");
  await expect(facts).not.toContainText("observability/scale/runs/");
});

test("a failed /api/runs shows the fixed message", async ({ page, guard }) => {
  guard.allowCsp = true; // the 500 logs one console error on purpose
  await page.route("**/api/runs", (route) => route.fulfill({ status: 500, json: { ok: false } }));
  await page.goto("/#/runs");
  await expect(page.getByRole("alert")).toContainText("The recorded data did not load.");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expectAxeClean(page);
});
