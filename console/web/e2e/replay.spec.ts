import { readFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";

import { expect, expectAxeClean, test } from "./fixtures";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The Replay screen against the real server:
// the library, the player, the evidence, the not-found and load-failure notices, hostile text in the recorded bodies,
// and the phone layout. Ported from the retired React app's e2e tests (journey, hostile, keyboard, theme). The windows are the recorded
// ones (observability/showcase/explorer.json). The player timer runs on page.clock, so no case waits on real time.
// The evidence table marks the cited cell by its class (no data-hit attribute, as in the React app).

type Rec = Record<string, unknown>;

// The recorded windows. The values the cases check come from this file, so a new recording changes the checks with it.
const recorded = JSON.parse(
  readFileSync(new URL("../../../observability/showcase/explorer.json", import.meta.url), "utf8"),
) as {
  replay: {
    windows: {
      id: string;
      steps: { n: number; tool: string; result_summary: { rows: Rec[] } }[];
      answer: { issuer: string; numbers: { value: number; cite: string }[] };
    }[];
  };
};
const WINDOWS = recorded.replay.windows;
const FIRST_WIN = WINDOWS[0];
const LAST_ID = WINDOWS[WINDOWS.length - 1].id;
const FIRST_STEP = FIRST_WIN.steps[0];
const FIRST_LABEL = `t${FIRST_STEP.n} ${FIRST_STEP.tool}`;
const FIRST_ROWS = FIRST_STEP.result_summary.rows.length;
const CITED = FIRST_WIN.answer.numbers[0];
const CITED_VALUE = String(CITED.value);
// The cite names the column last: "t1:rows.6.reject_rate" gives "reject_rate".
const CITED_COL = CITED.cite.split(".").pop() ?? "";
// The question, one item per tool call, and the answer.
const ITEMS = FIRST_WIN.steps.length + 2;

const ESC = "\u001b";
const BEL = "\u0007";
const RLO = "‮";
const PDF = "‬";
// Each marker is one kind of hostile text: ANSI colour, OSC 52 clipboard, bidi override, markup.
const HOSTILE = [
  `${ESC}[31mred${ESC}[0m`,
  `${ESC}]52;c;cHduZWQ=${BEL}`,
  `${RLO}evil${PDF}`,
  `<img src=x onerror="window.__pwned=1">`,
  `<script>window.__pwned=1</script>`,
  `<a href="x">link</a>`,
].join(" ");
const HOSTILE_MARKUP = `<img src=x onerror="window.__pwned=1">`;
// Clean turns each marker into "?" per character that is not printable ASCII (client-core sanitize.ts).
const SHOWN_ANSI = "?[31mred?[0m";
const SHOWN_OSC = "?]52;c;cHduZWQ=?";
const SHOWN_BIDI = "?evil?";
const SHOWN_MARKUP = `<img src=x onerror="window.__pwned=1">`;
// A long line: the screen cuts a text at 512 characters (bound.ts), so 700 characters never reach the page whole.
const LONG = "z".repeat(700);

const NOT_IN_LIST = "That window is not in the loaded list.";
const LOAD_FAILED = "The recorded data did not load.";
const EMPTY_WINDOWS = "No replay windows are recorded in this snapshot.";
const LOADING_WINDOWS = "Loading the replay windows.";
const EVIDENCE_EMPTY = "Select a citation in an answer to see the tool result behind it.";

const views = (page: Page) => page.getByRole("group", { name: "Console views" });
const library = (page: Page) => page.getByRole("region", { name: "Incident library (synthetic)" });
const row = (page: Page, id: string) => page.getByRole("button", { name: new RegExp(`^${id}`) });
const thread = (page: Page) => page.getByTestId("thread").locator("> *");
const live = (page: Page) => page.getByTestId("live");
const controls = (page: Page) => page.getByRole("group", { name: "Replay controls" });
const control = (page: Page, name: string) => controls(page).getByRole("button", { name, exact: true });
const heading = (page: Page, id: string) => page.getByRole("heading", { name: `Replay of window ${id}` });
const nav = (page: Page) => page.getByRole("navigation", { name: "Console sections" });
const firstCard = (page: Page) => page.getByRole("button", { name: new RegExp(`^${FIRST_LABEL}`) });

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

/** The player timers that are still waiting. The init script in the timer case fills the set. */
function liveTimers(page: Page) {
  return page.evaluate(() => (window as unknown as { __live: Set<number> }).__live.size);
}

test("the library lists every recorded window, each with its outcome", async ({ page }) => {
  await page.goto("/#/replay");
  await expect(library(page)).toBeVisible();
  await expect(library(page).getByRole("button", { name: /^w\d\d/ })).toHaveCount(WINDOWS.length);
  await expect(row(page, "w01")).toContainText("Answered");
  // The list rows carry no stop reason (data.py runs_body keeps id, from, to, truth and status only).
  await expect(row(page, "w04")).toContainText("Stopped");
  await expectAxeClean(page);
});

test("a window opens by click: the heading takes the focus, the hash names the window, the row is marked", async ({ page }) => {
  await page.goto("/#/replay");
  await row(page, "w01").click();
  await expect(heading(page, "w01")).toBeVisible();
  await expect(heading(page, "w01")).toBeFocused();
  await expect(page).toHaveURL(/#\/replay\/w01$/);
  await expect(row(page, "w01")).toHaveAttribute("aria-current", "true");
  await expect(row(page, "w01")).toContainText("Open");
});

test("a window opens by keyboard: Tab to the row, then Enter", async ({ page }) => {
  await page.goto("/#/replay");
  await tabTo(page, row(page, "w01"));
  await page.keyboard.press("Enter");
  await expect(heading(page, "w01")).toBeFocused();
  await expect(page).toHaveURL(/#\/replay\/w01$/);
});

test("Down, Up, Home and End move the focus between the rows and stop at both ends", async ({ page }) => {
  await page.goto("/#/replay");
  await tabTo(page, row(page, "w01"));
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "w02")).toBeFocused();
  await page.keyboard.press("End");
  await expect(row(page, LAST_ID)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, LAST_ID)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(row(page, "w01")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(row(page, "w01")).toBeFocused();
});

test("only one row is in the tab order, and the focused row shows a ring", async ({ page }) => {
  await page.goto("/#/replay");
  await tabTo(page, row(page, "w01"));
  const inOrder = await library(page).getByRole("button").evaluateAll((els) => els.filter((e) => e.tabIndex >= 0).length);
  expect(inOrder).toBe(1);
  const ring = await row(page, "w01").evaluate((el) => getComputedStyle(el).outlineWidth);
  expect(ring).toBe("2px");
});

test("a window in the hash opens its player on load", async ({ page }) => {
  await page.goto("/#/replay/w03");
  await expect(heading(page, "w03")).toBeVisible();
  await expect(row(page, "w03")).toHaveAttribute("aria-current", "true");
  await expect(thread(page)).toHaveCount(1);
});

test("Play reveals one item every 1200 ms to the end, and then Play and Pause are disabled", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-16T12:00:00Z") });
  await page.goto("/#/replay/w01");
  await expect(thread(page)).toHaveCount(1); // loaded first: a clock jump before the load would fire its timeout
  await page.clock.pauseAt(new Date("2026-12-16T13:00:00Z"));
  await control(page, "Play").click();
  await expect(thread(page)).toHaveCount(2);
  await page.clock.runFor(1200);
  await expect(thread(page)).toHaveCount(3);
  await page.clock.runFor(1200);
  await expect(thread(page)).toHaveCount(ITEMS);
  await expect(live(page)).toHaveText(`Answer: a finding on issuer ${FIRST_WIN.answer.issuer}.`);
  await expect(control(page, "Play")).toBeDisabled();
  await expect(control(page, "Pause")).toBeDisabled();
  await expect(control(page, "Step")).toBeDisabled();
});

test("Pause stops the timer and says Paused; Play resumes it", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-16T12:00:00Z") });
  await page.goto("/#/replay/w01");
  await expect(thread(page)).toHaveCount(1);
  await page.clock.pauseAt(new Date("2026-12-16T13:00:00Z"));
  await control(page, "Play").click();
  await page.clock.runFor(1200);
  await expect(thread(page)).toHaveCount(3);
  await control(page, "Pause").click();
  await expect(live(page)).toHaveText("Paused.");
  await page.clock.runFor(5000);
  await expect(thread(page)).toHaveCount(3);
  await expect(control(page, "Play")).toBeEnabled();
  await expect(control(page, "Pause")).toBeDisabled();
  await control(page, "Play").click();
  await page.clock.runFor(1200);
  await expect(thread(page)).toHaveCount(ITEMS);
});

test("Step reveals one item, Restart clears the evidence, Show all shows every item", async ({ page }) => {
  await page.goto("/#/replay/w01");
  await expect(thread(page)).toHaveCount(1);
  await control(page, "Step").click();
  await expect(thread(page)).toHaveCount(2);
  await expect(live(page)).toContainText(`Tool call t${FIRST_STEP.n}: ${FIRST_STEP.tool}`);
  // The tool card shows its rows in the evidence panel (the answer, with the cite chips, is not shown yet).
  await firstCard(page).click();
  await page.getByRole("button", { name: "Show rows in evidence", exact: true }).click();
  await expect(page.getByTestId("evidence")).toBeVisible();

  await control(page, "Restart").click();
  await expect(thread(page)).toHaveCount(1);
  await expect(live(page)).toHaveText("Replay restarted.");
  await expect(page.getByText(EVIDENCE_EMPTY)).toBeVisible();

  await control(page, "Show all").click();
  await expect(thread(page)).toHaveCount(ITEMS);
  await expect(live(page)).toHaveText(`All ${ITEMS} items shown.`);
  await expect(control(page, "Show all")).toBeDisabled();
  await expect(control(page, "Step")).toBeDisabled();
  await expect(control(page, "Play")).toBeDisabled();
});

test("the progress bar and the item count follow each change", async ({ page }) => {
  await page.goto("/#/replay/w01");
  const bar = page.getByRole("progressbar", { name: "Replay progress" });
  await expect(bar).toHaveJSProperty("max", ITEMS);
  await expect(bar).toHaveJSProperty("value", 1);
  await expect(page.getByText(`Item 1 of ${ITEMS}`)).toBeVisible();
  await control(page, "Step").click();
  await expect(bar).toHaveJSProperty("value", 2);
  await expect(page.getByText(`Item 2 of ${ITEMS}`)).toBeVisible();
  await control(page, "Show all").click();
  await expect(bar).toHaveJSProperty("value", ITEMS);
  await expect(page.getByText(`Item ${ITEMS} of ${ITEMS}`)).toBeVisible();
});

test("a tool card expands and collapses with Enter and Space, and keeps the focus", async ({ page }) => {
  await page.goto("/#/replay/w01");
  await control(page, "Show all").click();
  const card = firstCard(page);
  // The first card is t1; the second card (t2) has its own body with the same text.
  const body = page.getByText(/^Rows returned: /).first();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await expect(body).toBeHidden();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveAttribute("aria-expanded", "true");
  await expect(card).toBeFocused();
  await expect(body).toBeVisible();
  await page.keyboard.press("Space");
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await expect(card).toBeFocused();
  await expect(body).toBeHidden();
});

test("a cite chip shows its evidence cell and is marked pressed", async ({ page }) => {
  await page.goto("/#/replay/w01");
  await control(page, "Show all").click();
  const chip = page.getByRole("button", { name: `Show evidence t${FIRST_STEP.n} for number 1`, exact: true });
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const evidence = page.getByTestId("evidence");
  await expect(evidence.getByRole("heading", { name: FIRST_LABEL })).toBeVisible();
  await expect(evidence.locator("tbody .bg-amber-200")).toHaveText(CITED_VALUE);
  await expect(evidence.locator("tbody tr.bg-amber-100")).toHaveCount(1);
  await expect(evidence.locator("thead th.underline")).toHaveText(CITED_COL);
  await expect(evidence.locator("tbody th[scope=row]")).toHaveCount(FIRST_ROWS);
  await expectAxeClean(page);
});

test("a number with no tool evidence shows unsupported and no chip", async ({ page }) => {
  await page.goto("/#/replay/w07");
  await control(page, "Show all").click();
  await expect(page.locator("[data-unsupported]")).toHaveText("unsupported, no tool evidence");
  await expect(page.getByRole("button", { name: "Show evidence t2 for number 2", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show evidence t1 for number 1", exact: true })).toBeVisible();
  await expectAxeClean(page);
});

test("a reported issuer with no tool row shows the unsupported note (w08)", async ({ page }) => {
  await page.goto("/#/replay/w08");
  await control(page, "Show all").click();
  await expect(thread(page).last()).toContainText("p99 (unsupported, no tool evidence)");
  await expectAxeClean(page);
});

test("a stopped window shows the stopped notice (w04)", async ({ page }) => {
  await page.goto("/#/replay/w04");
  await control(page, "Show all").click();
  await expect(page.getByRole("group", { name: "Stopped window" })).toContainText("input cap");
  await expectAxeClean(page);
});

test("an invalid id shows the not-found notice, and the page stays usable", async ({ page }) => {
  await page.goto("/#/replay/bad$id");
  await expect(page.getByText(NOT_IN_LIST)).toBeVisible();
  await row(page, "w01").click();
  await expect(heading(page, "w01")).toBeVisible();
});

test("an unknown valid id shows the not-found notice, and the page stays usable", async ({ page }) => {
  await page.goto("/#/replay/w99");
  await expect(page.getByText(NOT_IN_LIST)).toBeVisible();
  await row(page, "w02").click();
  await expect(heading(page, "w02")).toBeVisible();
});

test("a failed /api/runs shows the fixed load text, and Try again loads the list", async ({ page, guard }) => {
  guard.allowCsp = true; // the 500 logs one console error on purpose
  let calls = 0;
  await page.route("**/api/runs", async (route) => {
    calls += 1;
    if (calls === 1) await route.fulfill({ status: 500, json: { ok: false } });
    else await route.fallback();
  });
  await page.goto("/#/replay");
  await expect(page.getByRole("alert")).toContainText(LOAD_FAILED);
  await expectAxeClean(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(library(page).getByRole("button", { name: /^w\d\d/ })).toHaveCount(WINDOWS.length);
});

test("an empty list shows the empty card, and the hero button is disabled", async ({ page }) => {
  await page.route("**/api/runs", async (route) => {
    const body = (await (await route.fetch()).json()) as { replay: { windows: unknown[] } };
    body.replay.windows = [];
    await route.fulfill({ json: body });
  });
  await page.goto("/#/replay");
  await expect(page.getByText(EMPTY_WINDOWS)).toBeVisible();
  await expect(page.getByRole("button", { name: "Replay an incident" })).toBeDisabled();
  await expect(page.locator("dd").first()).toHaveText("0");
});

test("the loading cards show while the list loads, and the hero figure shows a dash", async ({ page }) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/runs", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/#/replay");
  await expect(page.getByRole("status").first()).toContainText(LOADING_WINDOWS);
  await expect(page.locator("dd").first()).toHaveText("-");
  release();
  await expect(page.locator("dd").first()).toHaveText(String(WINDOWS.length));
});

test("hostile text in the recorded bodies shows as cleaned text and injects nothing", async ({ page }) => {
  const dialogs: string[] = [];
  const pageErrors: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route("**/api/runs", async (route) => {
    const body = (await (await route.fetch()).json()) as {
      replay: { source_label: string; windows: { truth: unknown[] }[] };
    };
    body.replay.source_label = HOSTILE;
    body.replay.windows[0].truth = [{ issuer: HOSTILE, type: LONG, grade: "medium" }];
    await route.fulfill({ json: body });
  });
  await page.route("**/api/replay/w01", async (route) => {
    const body = (await (await route.fetch()).json()) as { window: Rec };
    const win = body.window as { steps: Rec[]; answer: Rec };
    const [step] = win.steps;
    step.tool = HOSTILE;
    step.args_summary = LONG;
    // A step number the schema lets through: a number, far outside the recorded 1 to 2.
    step.n = 1e21;
    // A row key that is a column name (__proto__ matches the column rule) and one that is markup (the rule drops it).
    const rows = (step.result_summary as { rows: Rec[] }).rows;
    Object.defineProperty(rows[0], "__proto__", { value: "proto", enumerable: true, configurable: true, writable: true });
    rows[0][HOSTILE_MARKUP] = "x";
    // The first number: a hostile cite (no chip), a hostile label and a hostile value.
    const [num] = win.answer.numbers as Rec[];
    num.cite = HOSTILE_MARKUP;
    num.label = HOSTILE;
    num.value = HOSTILE;
    win.answer.note = HOSTILE;
    win.answer.issuer = HOSTILE;
    await route.fulfill({ json: body });
  });
  await page.goto("/#/replay/w01");
  await expect(heading(page, "w01")).toBeVisible();
  const urlBefore = page.url();
  const scriptsBefore = await page.evaluate(() => document.querySelectorAll("script").length);
  await control(page, "Show all").click();

  const main = page.getByRole("main");
  await expect(main).toContainText(SHOWN_ANSI);
  await expect(main).toContainText(SHOWN_OSC);
  await expect(main).toContainText(SHOWN_BIDI);
  await expect(main).toContainText(SHOWN_MARKUP);
  await expect(row(page, "w01")).toContainText(SHOWN_BIDI);
  // The hostile cite is unsupported: the note shows and no chip is a button.
  await expect(page.locator("[data-unsupported]")).toHaveText("unsupported, no tool evidence");
  await expect(page.getByRole("button", { name: /^Show evidence/ })).toHaveCount(0);
  await expect(page.getByText(`Item ${ITEMS} of ${ITEMS}`)).toBeVisible();

  // The evidence panel shows the step's columns: the __proto__ column is a head, the markup key is not.
  // The step label is no longer t1 here, so the first button of the thread is the tool card.
  await thread(page).getByRole("button").first().click();
  await page.getByRole("button", { name: "Show rows in evidence", exact: true }).click();
  const heads = await page.getByTestId("evidence").locator("thead th").allTextContents();
  expect(heads).toContain("__proto__");
  expect(heads.join("")).not.toContain("<img");

  const dom = await page.evaluate(() => ({
    markup: document.querySelectorAll("#root img, #root iframe, #root script, #root object, #root embed, #root form, #root a, #root [href], #root [onerror]").length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
    text: document.body.textContent ?? "",
    scripts: document.querySelectorAll("script").length,
    markupIds: document.querySelectorAll('[id*="<"]').length,
  }));
  expect(dom.markup).toBe(0);
  expect(dom.markupIds).toBe(0);
  expect(dom.scripts).toBe(scriptsBefore);
  expect(dom.pwned).toBe(true);
  await expect(page.locator("img")).toHaveCount(0);
  for (const marker of [ESC, BEL, RLO, PDF]) expect(dom.text).not.toContain(marker);
  expect(dom.text).not.toContain("z".repeat(600));
  expect(page.url()).toBe(urlBefore);
  expect(dialogs).toEqual([]);
  expect(pageErrors).toEqual([]);
  await noSidewaysScroll(page);
  await expectAxeClean(page);
});

test("a window whose body names another id shows the load failure, and the page stays usable", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await page.route("**/api/replay/w02", async (route) => {
    const body = (await (await route.fetch()).json()) as { window: Rec };
    body.window.id = HOSTILE;
    await route.fulfill({ json: body });
  });
  await page.goto("/#/replay/w02");
  await expect(page.getByText(LOAD_FAILED)).toBeVisible();
  await expect(page.locator("img")).toHaveCount(0);
  await row(page, "w01").click();
  await expect(heading(page, "w01")).toBeVisible();
  const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned);
  expect(pwned).toBeUndefined();
  expect(dialogs).toEqual([]);
});

test.describe("phone width (390 wide)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the player with every item, and the library, have no sideways scroll", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await expect(heading(page, "w01")).toBeVisible();
    await control(page, "Show all").click();
    await noSidewaysScroll(page);
    await page.getByRole("button", { name: "All windows" }).click();
    await expect(library(page)).toBeVisible();
    await noSidewaysScroll(page);
  });

  test("the Windows and Replay switch works by keyboard, and aria-pressed follows it", async ({ page }) => {
    await page.goto("/#/replay");
    const windowsTab = views(page).getByRole("button", { name: "Windows", exact: true });
    const replayTab = views(page).getByRole("button", { name: "Replay", exact: true });
    await expect(replayTab).toHaveAttribute("aria-pressed", "true");
    await expect(windowsTab).toHaveAttribute("aria-pressed", "false");
    await tabTo(page, windowsTab);
    await page.keyboard.press("Enter");
    await expect(windowsTab).toHaveAttribute("aria-pressed", "true");
    await expect(library(page)).toBeVisible();
    await tabTo(page, replayTab);
    await page.keyboard.press("Space");
    await expect(replayTab).toHaveAttribute("aria-pressed", "true");
    await expect(library(page)).toBeHidden();
  });
});

test("leaving the screen while it plays raises no error, and the timer stops", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.clock.install({ time: new Date("2026-12-16T12:00:00Z") });
  // Keeps the ids of the timers that wait 1200 ms (the player's STEP_MS). A timer leaves the set when it fires or is cleared.
  await page.addInitScript(() => {
    const live = new Set<number>();
    const host = window as unknown as {
      __live: Set<number>;
      setTimeout: (fn: () => void, ms: number) => number;
      clearTimeout: (id: number) => void;
    };
    host.__live = live;
    const realSet = host.setTimeout;
    const realClear = host.clearTimeout;
    host.setTimeout = (fn, ms) => {
      const id = realSet(() => {
        live.delete(id);
        fn();
      }, ms);
      if (ms === 1200) live.add(id);
      return id;
    };
    host.clearTimeout = (id) => {
      live.delete(id);
      realClear(id);
    };
  });
  await page.goto("/#/replay/w01");
  await expect(thread(page)).toHaveCount(1);
  await page.clock.pauseAt(new Date("2026-12-16T13:00:00Z"));
  await control(page, "Play").click();
  await expect.poll(() => liveTimers(page)).toBe(1);
  await nav(page).getByRole("button", { name: "Security" }).click();
  await expect(page).toHaveURL(/#\/security$/);
  await expect.poll(() => liveTimers(page)).toBe(0);
  await page.clock.runFor(5000);
  await expect(page.getByRole("heading", { level: 2, name: "Security checks" })).toBeVisible();
  expect(pageErrors).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/#\/replay\/w01$/);
  await expect(thread(page)).toHaveCount(1);
});

test("the Replay screen is the first screen and shows the hero", async ({ page }) => {
  await page.goto("/");
  await expect(nav(page).getByRole("button", { name: "Replay" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "Watch an incident investigation, step by step" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Replay an incident" })).toBeEnabled();
});
