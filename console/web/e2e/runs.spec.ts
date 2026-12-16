import { readFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";

import { expect, expectAxeClean, test } from "./fixtures";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The Runs screen against the real server:
// the three groups and their lists, a run opened by click, by keys and by hash, the facts and the source line, the
// scale chart and its table, the notices, hostile text in a modified /api/runs, and the phone layout. The counts and
// the numbers come from the recorded snapshot (observability/showcase/explorer.json), so a new recording changes the checks.

type Rec = Record<string, unknown>;
type RecRun = { id: string; family: string; size_events?: unknown; run_seconds?: unknown };
type Plotted = RecRun & { size_events: number; run_seconds: number };

const recorded = JSON.parse(
  readFileSync(new URL("../../../observability/showcase/explorer.json", import.meta.url), "utf8"),
) as {
  runs: (RecRun & { detail_ref?: unknown })[];
  detail: Record<string, { facts: { label: string; value: unknown }[] }>;
  replay: { windows: { id: string }[] };
};

const SCALE_IDS = recorded.runs.filter((r) => r.family === "scale").map((r) => r.id);
const LAUNCH_IDS = recorded.runs.filter((r) => r.family === "launch").map((r) => r.id);
const WINDOW_IDS = recorded.replay.windows.map((w) => w.id);
// The scale runs the chart plots: a recorded size and run time (the same rule as ladderBars in lib/runs.ts).
const isPlotted = (r: RecRun): r is Plotted =>
  r.family === "scale" && typeof r.size_events === "number" && typeof r.run_seconds === "number";
const PLOTTED = recorded.runs.filter(isPlotted);
const BY_LADDER = [...PLOTTED].sort((a, b) => a.size_events - b.size_events || a.run_seconds - b.run_seconds);
const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// A recorded scale run with its detail (facts and checks) and a recorded cost in USD.
const RUN = "exercise-20261007T145442Z";
const RUN_COST = (recorded.detail[RUN].facts.find((f) => f.label === "Cost")?.value as number).toFixed(4);
// A run id of 59 characters with hyphens: it wraps at each hyphen on a phone.
const LONG_ID = `long-${"abcdefghij".repeat(5)}-end`;

const SCALE_TAB = `Scale runs (${SCALE_IDS.length})`;
const LAUNCH_TAB = `Launch Day (${LAUNCH_IDS.length})`;
const E1_TAB = `E1 windows (${WINDOW_IDS.length})`;

const NOT_IN_LIST = "That run is not in the loaded list.";
const LOAD_FAILED = "The recorded data did not load.";
const DETAIL_FAILED = "The facts of this run did not load.";
const SYNTHETIC = "Illustrative values / synthetic.";
const NOTHING_SELECTED = "Select a run in the list to see its facts.";

// The hostile corpus: ANSI colour, OSC 52 clipboard, bidi override, markup. Clean turns each into "?" (client-core sanitize.ts).
const ESC = "\u001b";
const BEL = "\u0007";
const RLO = "‮";
const PDF = "‬";
const HOSTILE = [
  `${ESC}[31mred${ESC}[0m`,
  `${ESC}]52;c;cHduZWQ=${BEL}`,
  `${RLO}evil${PDF}`,
  `<img src=x onerror="window.__pwned=1">`,
  `<script>window.__pwned=1</script>`,
  `<a href="x">link</a>`,
].join(" ");
const SHOWN_ANSI = "?[31mred?[0m";
const SHOWN_OSC = "?]52;c;cHduZWQ=?";
const SHOWN_BIDI = "?evil?";
const SHOWN_MARKUP = `<img src=x onerror="window.__pwned=1">`;

const group = (page: Page) => page.getByRole("group", { name: "Run groups" });
const tab = (page: Page, name: string) => group(page).getByRole("button", { name, exact: true });
const list = (page: Page) => page.getByRole("list", { name: "Run list" });
const row = (page: Page, id: string) => list(page).getByRole("button", { name: new RegExp(`^${id}`) });
const facts = (page: Page) => page.getByTestId("facts");
const heading = (page: Page, id: string) => facts(page).getByRole("heading", { level: 3, name: id });
const figure = (page: Page) => page.getByRole("figure");

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

/** Tab until the target has the focus. A keyboard user reaches a control this way. */
async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((n) => n === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the focus never reached the target");
}

/** A modified /api/runs: the recorded body, with the source paths that pass the filter removed. */
async function routeRuns(page: Page, edit: (body: { generated_from: { path: string }[]; runs: Rec[] }) => void) {
  await page.route("**/api/runs", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { generated_from: { path: string }[]; runs: Rec[] };
    edit(body);
    await route.fulfill({ response: res, json: body });
  });
}

/** Adds one scale run with a long id, and its detail, to the recorded list. */
async function routeLongRun(page: Page) {
  await routeRuns(page, (body) => {
    body.runs.push({
      id: LONG_ID,
      family: "scale",
      kind: "exercise",
      status: "SUCCEEDED",
      start: "2026-12-01T10:00:00Z",
      end: "2026-12-01T10:05:00Z",
      size_events: 1000,
      run_seconds: 12.5,
      events_per_second: 80,
      cost_usd: 0.001,
      cost_estimated: true,
      dq: { passed: true, errors: 0, warnings: 0 },
      steps: [],
    });
  });
  await page.route(`**/api/runs/${LONG_ID}`, (route) =>
    route.fulfill({ json: { ok: true, id: LONG_ID, detail: { facts: [], checks: [] } } }),
  );
}

// The hostile body is written as JSON text, so a "__proto__" key is an own key, as in a real response.
const j = (v: unknown) => JSON.stringify(v);
const HOSTILE_RUN = `{"id":"x-run","family":"scale","kind":${j(HOSTILE)},"status":${j(HOSTILE)},"start":${j(HOSTILE)},"end":${j(HOSTILE)},"size_events":1e308,"run_seconds":1e308,"events_per_second":1,"cost_usd":0.01,"cost_estimated":true,"dq":{"passed":true,"errors":0,"warnings":0},"steps":[{"state":${j(HOSTILE)},"seconds":1}],"__proto__":{"polluted":"yes"}}`;
const NEG_RUN = `{"id":"x-neg","family":"scale","kind":"exercise","status":"SUCCEEDED","start":"2026-12-01T10:00:00Z","end":"2026-12-01T10:05:00Z","size_events":10,"run_seconds":-5,"events_per_second":1,"cost_usd":"NaN","cost_estimated":true,"dq":{"passed":true,"errors":0,"warnings":0},"steps":[]}`;
const NAN_RUN = `{"id":"x-nan","family":"scale","kind":"exercise","status":"SUCCEEDED","start":"2026-12-01T10:00:00Z","end":"2026-12-01T10:05:00Z","size_events":"NaN","run_seconds":"NaN","events_per_second":"NaN","cost_usd":1,"cost_estimated":true,"dq":{"passed":true,"errors":0,"warnings":0},"steps":[]}`;
const HOSTILE_BODY = `{"ok":true,"labels":{"run":"recorded run of synthetic data","replay":"synthetic","persona":"(fictional)"},"runs":[${HOSTILE_RUN},${NEG_RUN},${NAN_RUN}],"replay":{"source_label":"frozen synthetic sample","windows":[]}}`;
const HOSTILE_DETAIL = `{"ok":true,"id":"x-run","detail":{"facts":[{"label":${j(HOSTILE)},"value":${j(HOSTILE)},"unit":${j(HOSTILE)}},{"label":"Huge","value":1e308,"unit":"usd"}],"checks":[{"name":${j(HOSTILE)},"status":${j(HOSTILE)}}]}}`;

test("the journey: the Runs screen, the scale group, a run by click, the facts and the chart table", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Console sections" }).getByRole("button", { name: "Runs", exact: true }).click();
  await expect(page).toHaveURL(/#\/runs$/);
  await expect(page.getByRole("heading", { name: "Run explorer" })).toBeVisible();
  await expect(tab(page, SCALE_TAB)).toHaveAttribute("aria-pressed", "true");
  await expect(list(page).getByRole("button")).toHaveCount(SCALE_IDS.length);
  await expect(page.getByText(NOTHING_SELECTED)).toBeVisible();
  await expect(figure(page)).toHaveCount(1);
  await expectAxeClean(page);

  await row(page, RUN).click();
  await expect(page).toHaveURL(new RegExp(`#/runs/${RUN}$`));
  await expect(heading(page, RUN)).toBeFocused();
  await expect(facts(page).getByText("Checks", { exact: true })).toBeVisible();
  await expect(facts(page).getByText("recorded run of synthetic data", { exact: true })).toBeVisible();
  const cost = facts(page).locator("dt", { hasText: /^Cost$/ }).locator("..");
  await expect(cost).toContainText(`$${RUN_COST} (estimated)`);
  await expect(cost).toContainText("Source: run detail");
  await expect(facts(page)).toContainText(`Source: observability/scale/runs/${RUN}.json.`);
  await expect(facts(page)).toContainText(SYNTHETIC);
  await expectAxeClean(page);

  await figure(page).getByText("Data table of the chart").click();
  await expect(figure(page).getByRole("table")).toBeVisible();
  await expectAxeClean(page);

  await tab(page, LAUNCH_TAB).click();
  await expect(tab(page, LAUNCH_TAB)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/no end time, run time or cost/)).toBeVisible();
  await expect(figure(page)).toHaveCount(0);
  await expect(list(page).getByRole("button")).toHaveCount(LAUNCH_IDS.length);
  await expectAxeClean(page);
});

test("the three groups show the recorded counts, and each list holds its rows", async ({ page }) => {
  await page.goto("/#/runs");
  await expect(list(page).getByRole("button")).toHaveCount(SCALE_IDS.length);
  await tab(page, LAUNCH_TAB).click();
  await expect(list(page).getByRole("button")).toHaveCount(LAUNCH_IDS.length);
  await tab(page, E1_TAB).click();
  await expect(list(page).getByRole("button")).toHaveCount(WINDOW_IDS.length);
  await expect(row(page, "w04")).toContainText("Stopped");
  await expect(row(page, "w01")).toContainText("Answered");
  await expect(figure(page)).toHaveCount(0);
});

test("a group with no runs says so, and its list is empty", async ({ page }) => {
  await routeRuns(page, (body) => {
    body.runs = body.runs.filter((r) => r.family !== "launch");
  });
  await page.goto("/#/runs");
  await group(page).getByRole("button", { name: /^Launch Day/ }).click();
  await expect(page.getByText("No runs in this group.")).toBeVisible();
  await expect(list(page).getByRole("button")).toHaveCount(0);
});

test("a run in the hash opens with its group, and a window in the hash opens with the E1 group", async ({ page }) => {
  await page.goto(`/#/runs/${RUN}`);
  await expect(tab(page, SCALE_TAB)).toHaveAttribute("aria-pressed", "true");
  await expect(heading(page, RUN)).toBeVisible();
  await expect(row(page, RUN)).toHaveAttribute("aria-current", "true");
  await expect(row(page, RUN).getByText("Open", { exact: true })).toBeVisible();
  await page.goto("/#/runs/w03");
  await expect(tab(page, E1_TAB)).toHaveAttribute("aria-pressed", "true");
  await expect(heading(page, "w03")).toBeVisible();
});

test("the run list: Down, Up, Home and End move the focus, and Enter opens the run", async ({ page }) => {
  await page.goto("/#/runs");
  const rows = list(page).getByRole("button");
  await tabTo(page, rows.first());
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/runs/${SCALE_IDS[1]}$`));
  await expect(heading(page, SCALE_IDS[1])).toBeFocused();
});

test("an E1 window: the facts show its source and truth, and Open replay goes to its replay", async ({ page }) => {
  await page.goto("/#/runs");
  await tab(page, E1_TAB).click();
  await row(page, "w03").click();
  await expect(facts(page).getByText("Truth", { exact: true })).toBeVisible();
  await expect(facts(page)).toContainText("Source: agents/triage/frozen/records/w03.json.");
  await expect(facts(page)).toContainText(SYNTHETIC);
  await expectAxeClean(page);
  await facts(page).getByRole("button", { name: "Open replay", exact: true }).click();
  await expect(page).toHaveURL(/#\/replay\/w03$/);
  await expect(page.getByRole("heading", { name: "Replay of window w03" })).toBeVisible();
});

test("a launch run: its facts show its source path", async ({ page }) => {
  await page.goto("/#/runs");
  await tab(page, LAUNCH_TAB).click();
  await row(page, LAUNCH_IDS[0]).click();
  await expect(heading(page, LAUNCH_IDS[0])).toBeVisible();
  await expect(facts(page)).toContainText(`Source: observability/launch/runs/${LAUNCH_IDS[0]}/run.json.`);
});

test("an invalid id and an unknown valid id show the not-found notice, and the page stays usable", async ({ page }) => {
  await page.goto("/#/runs/bad$id");
  await expect(page.getByText(NOT_IN_LIST)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: NOT_IN_LIST })).toHaveCount(1);
  await expect(facts(page)).toHaveCount(0);
  await row(page, SCALE_IDS[0]).click();
  await expect(heading(page, SCALE_IDS[0])).toBeVisible();
  await page.goto("/#/runs/not-a-real-run");
  await expect(page.getByText(NOT_IN_LIST)).toBeVisible();
  await expect(facts(page)).toHaveCount(0);
  await row(page, SCALE_IDS[1]).click();
  await expect(heading(page, SCALE_IDS[1])).toBeVisible();
});

// Chromium's own accessibility tree (Playwright's name matching does not see what a <wbr> adds).
test("the break points in a run id add nothing to its accessible name", async ({ page }) => {
  await page.goto(`/#/runs/${RUN}`);
  await expect(heading(page, RUN)).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const names = (role: string) => nodes.filter((n) => n.role?.value === role).map((n) => String(n.name?.value));
  expect(names("heading")).toContain(RUN);
});

test("a source path shows only if /api/runs lists it in generated_from", async ({ page }) => {
  await routeRuns(page, (body) => {
    body.generated_from = body.generated_from.filter((g) => !g.path.startsWith("observability/scale/"));
  });
  await page.goto("/#/runs");
  await row(page, RUN).click();
  await expect(facts(page).getByText("Checks", { exact: true })).toBeVisible();
  await expect(facts(page)).toContainText(SYNTHETIC);
  await expect(facts(page)).not.toContainText("observability/scale/runs/");
});

test("the scale chart is one figure of plain SVG, with no style attribute, and its table shows the same numbers", async ({ page }) => {
  await page.goto("/#/runs");
  await expect(figure(page)).toHaveCount(1);
  await expect(figure(page).locator("svg")).toHaveCount(PLOTTED.length);
  expect(await page.evaluate(() => document.querySelectorAll("[style]").length)).toBe(0);
  expect(
    await page.evaluate(() => document.querySelectorAll("#root img, #root image, #root iframe, #root script").length),
  ).toBe(0);
  await figure(page).getByText("Data table of the chart").click();
  const table = figure(page).getByRole("table");
  await expect(table).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(PLOTTED.length);
  // Each row: the run id, the events, the run time, the cost. The chart and the table read the same counts.
  const cells = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => td.textContent ?? "")),
  );
  expect(cells.map((c) => c[0])).toEqual(BY_LADDER.map((r) => grouped(r.size_events)));
  expect(await figure(page).getByText(/ events$/).allTextContents()).toEqual(
    BY_LADDER.map((r) => `${grouped(r.size_events)} events`),
  );
  for (const c of cells) expect(c[2]).toContain("(estimated)");
  await expectAxeClean(page);
});

test("Open replay from a window goes to its replay route", async ({ page }) => {
  await page.goto("/#/runs/w01");
  await expect(facts(page).getByRole("button", { name: "Open replay", exact: true })).toBeVisible();
  await facts(page).getByRole("button", { name: "Open replay", exact: true }).click();
  await expect(page).toHaveURL(/#\/replay\/w01$/);
});

test("a failed /api/runs shows the fixed load text, and Try again loads the list", async ({ page, guard }) => {
  guard.allowCsp = true; // the 500 logs one console error on purpose
  let calls = 0;
  await page.route("**/api/runs", async (route) => {
    calls += 1;
    if (calls === 1) await route.fulfill({ status: 500, json: { ok: false } });
    else await route.fallback();
  });
  await page.goto("/#/runs");
  await expect(page.getByRole("alert")).toContainText(LOAD_FAILED);
  await expectAxeClean(page);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(list(page).getByRole("button")).toHaveCount(SCALE_IDS.length);
});

test("a failed /api/runs/<id> shows the fixed text, and the page stays usable", async ({ page, guard }) => {
  guard.allowCsp = true; // the 500 logs one console error on purpose
  await page.route(`**/api/runs/${RUN}`, (route) => route.fulfill({ status: 500, json: { ok: false } }));
  await page.goto(`/#/runs/${RUN}`);
  await expect(page.getByRole("alert")).toContainText(DETAIL_FAILED);
  await expect(heading(page, RUN)).toBeVisible();
  await row(page, SCALE_IDS[1]).click();
  await expect(heading(page, SCALE_IDS[1])).toBeVisible();
});

test("a late reply for the run you left does not show in the facts of the run you opened", async ({ page }) => {
  const [A, B] = [SCALE_IDS[0], SCALE_IDS[1]];
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // The reply for run A waits until the test releases it.
  await page.route(`**/api/runs/${A}`, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`/#/runs/${A}`);
  await expect(facts(page)).toContainText(`Source: observability/scale/runs/${A}.json.`);
  await row(page, B).click();
  await expect(heading(page, B)).toBeFocused();
  await expect(facts(page).getByText("Checks", { exact: true })).toBeVisible();
  const aReply = page.waitForResponse(`**/api/runs/${A}`);
  release();
  await aReply;
  await expect(heading(page, A)).toHaveCount(0);
  await expect(facts(page)).not.toContainText(A);
  await expect(facts(page)).toContainText(`Source: observability/scale/runs/${B}.json.`);
  await expect(page.getByRole("main")).not.toContainText(`observability/scale/runs/${A}.json`);
  await expect(heading(page, B)).toBeVisible();
});

test("hostile text and extreme numbers in /api/runs show as cleaned text, and inject nothing", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route("**/api/runs", (route) => route.fulfill({ contentType: "application/json", body: HOSTILE_BODY }));
  await page.route("**/api/runs/x-run", (route) => route.fulfill({ contentType: "application/json", body: HOSTILE_DETAIL }));
  await page.goto("/#/runs");
  await expect(list(page).getByRole("button")).toHaveCount(3);
  const main = page.getByRole("main");
  await expect(main).toContainText(SHOWN_ANSI);
  await expect(main).toContainText(SHOWN_OSC);
  await expect(main).toContainText(SHOWN_BIDI);

  // The chart bars: the run with the largest time is 100 wide, the negative one is 0, and no width leaves 0..100.
  const bars = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".chart-bar")).map((el) => Number(el.getAttribute("width"))),
  );
  expect(bars).toEqual([0, 100]);

  await row(page, "x-run").click();
  await expect(facts(page).getByText("Checks", { exact: true })).toBeVisible();
  await expect(facts(page)).toContainText(SHOWN_MARKUP);
  await expect(facts(page)).toContainText(SHOWN_ANSI);
  await expect(facts(page)).toContainText("(estimated)");

  const dom = await page.evaluate(() => ({
    markup: document.querySelectorAll(
      "#root img, #root image, #root iframe, #root script, #root object, #root embed, #root form, #root a, #root [href], #root [src], #root [onerror], #root [onclick], #root [onload]",
    ).length,
    pwned: (window as unknown as { __pwned?: number }).__pwned,
    polluted: (({} as Record<string, unknown>).polluted),
    text: document.body.textContent ?? "",
  }));
  expect(dom.markup).toBe(0);
  expect(dom.pwned).toBeUndefined();
  expect(dom.polluted).toBeUndefined();
  for (const marker of [ESC, BEL, RLO, PDF]) expect(dom.text).not.toContain(marker);
  expect(dom.text).not.toContain("NaN");
  expect(pageErrors).toEqual([]);
  await noSidewaysScroll(page);
  await expectAxeClean(page);
});

test("the facts of a run open by keyboard: Enter on the row, and the Open replay button by Tab and Enter", async ({ page }) => {
  await page.goto("/#/runs/w02");
  await tabTo(page, facts(page).getByRole("button", { name: "Open replay", exact: true }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/replay\/w02$/);
});

test.describe("phone width (390 wide)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a long run id wraps: no sideways scroll, and the heading fits the width", async ({ page }) => {
    await routeLongRun(page);
    await page.goto(`/#/runs/${LONG_ID}`);
    await expect(heading(page, LONG_ID)).toBeVisible();
    await noSidewaysScroll(page);
    const box = await heading(page, LONG_ID).boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(390);
    expect(await page.getByRole("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expectAxeClean(page);
  });

  test("the runs screen with a run and the chart table open has no sideways scroll", async ({ page }) => {
    await page.goto(`/#/runs/${RUN}`);
    await expect(facts(page).getByText("Checks", { exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await figure(page).getByText("Data table of the chart").click();
    await expect(figure(page).getByRole("table")).toBeVisible();
    await noSidewaysScroll(page);
    await tab(page, E1_TAB).click();
    await row(page, "w07").click();
    await expect(facts(page).getByText("Truth", { exact: true })).toBeVisible();
    await noSidewaysScroll(page);
  });
});
