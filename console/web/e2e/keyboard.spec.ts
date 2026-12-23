import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect, LONG_TEXT, mockAws, newSessionWithTurn, withExtraModels } from "./helpers";

// ADR 0040 D2. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. Keyboard cases of each dialog, panel
// and list, against the real server with the fake model. The AWS reads are answered by page.route (helpers.ts),
// so no AWS call is made. Model and session lists are made with page.route only where a case needs a second
// model or hostile text. Each case that does not apply to a component is named "not applicable: reason".

const DELETE_TITLE = "Delete this session?";
const LIVE_TITLE = "Live status";
const LIVE_BODY = "Live read, costs cents. Run?";
const ESC = "\u001b";
const RLO = "\u202e";

/** Each delete request is recorded and then sent on, so the real server deletes the session. */
async function recordDeletes(page: Page): Promise<string[]> {
  const deletes: string[] = [];
  await page.route(/\/api\/inv\/sessions\/[^/]+\/delete$/, async (route) => {
    deletes.push(route.request().url());
    await route.continue();
  });
  return deletes;
}

/** True when the focus is inside a dialog or an alert dialog. */
async function focusInsideLayer(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'));
}

async function outlineOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).outlineWidth);
}

/** Typing and paste (insertText) while a layer is open must not change the composer. */
// No space in the typed text: a space on a focused button presses it, and that would close the layer.
async function expectComposerUntouched(page: Page): Promise<void> {
  await expect.poll(() => focusInsideLayer(page)).toBe(true);
  await page.keyboard.type("typedwhileopen");
  await page.keyboard.insertText("pastedwhileopen");
  await expect.poll(() => focusInsideLayer(page)).toBe(true);
  // Each test checks the composer value after the layer closes.
}

/**
 * Kobalte arms its "click outside" listener inside `setTimeout(0)` after a dialog mounts (see
 * createInteractOutside in @kobalte/core). A page timer scheduled now runs after that one
 * (same delay, first in first out), so awaiting it means the listener is armed. On a slow CI runner
 * the dialog can be visible and focused before this timer has run, and an early click is ignored.
 */
async function outsideClickIsArmed(page: Page): Promise<void> {
  for (let i = 0; i < 2; i += 1) await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/**
 * True when the highlighted option is the first or the last option now in the list. The list can re-render
 * after it opens, which gives its options new ids, so the edge id is read at the moment of the check and is
 * not kept from an earlier read.
 */
async function optionEdgeIsHighlighted(page: Page, edge: "first" | "last"): Promise<boolean> {
  return page.evaluate((which) => {
    const active = document.activeElement;
    const current =
      active?.getAttribute("role") === "option"
        ? active.id
        : (document.querySelector('[role="listbox"]')?.getAttribute("aria-activedescendant") ?? null);
    const options = document.querySelectorAll('[role="listbox"] [role="option"]');
    if (current === null || options.length === 0) return false;
    const target = which === "first" ? options[0] : options[options.length - 1];
    return target.id === current;
  }, edge);
}

async function firstIsHighlighted(page: Page): Promise<boolean> {
  return optionEdgeIsHighlighted(page, "first");
}

async function lastIsHighlighted(page: Page): Promise<boolean> {
  return optionEdgeIsHighlighted(page, "last");
}

/**
 * True when the DOM focus itself is on the last option. The highlight (aria-activedescendant) can reach the last option
 * a moment before the DOM focus does; Enter acts on the focused option, so a case that presses Enter waits for this.
 */
async function lastIsFocused(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const options = document.querySelectorAll('[role="listbox"] [role="option"]');
    return options.length > 0 && document.activeElement === options[options.length - 1];
  });
}

/**
 * Presses an idempotent key (Home or End) until the check holds. The list can take the key before its own focus
 * state is ready; Kobalte then moves the marked key without moving the DOM focus, and the first press is lost
 * (a flaky CI failure: after End the first option was still the active one). Pressing the key again is safe,
 * because the key goes to the same place, and the check still fails if the key never works.
 */
async function pressUntil(page: Page, key: "Home" | "End", check: (page: Page) => Promise<boolean>): Promise<void> {
  await expect(async () => {
    await page.keyboard.press(key);
    expect(await check(page)).toBe(true);
  }).toPass({ timeout: 5000 });
}

/**
 * Waits until keyboard focus is on an option of the open model list. The list opens with its focus on the
 * listbox and then moves it to an option, so the keys of a case are sent only after that move.
 */
async function optionHasFocus(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

/**
 * Holds the reply of the Runs read until the returned function is called. The reply is the mock text,
 * so no AWS call is made. Used by the cases where a late reply meets another layer or an Escape.
 */
async function holdRuns(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/inv\/aws\/runs$/, async (route) => {
    await held;
    const body = { ok: true, command: "runs", source: "recorded", available: true, text: LONG_TEXT };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return () => release();
}

/** Every open dialog and alert dialog. One layer at a time means this count is at most 1. */
const layers = (page: Page) => page.locator('[role="dialog"], [role="alertdialog"]');

// ---------- The two confirm dialogs ----------

test.describe("delete confirm", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
    await newSessionWithTurn(page, "delete me");
  });

  test("open: the title and the body show, and the dialog has the focus", async ({ page }) => {
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: DELETE_TITLE });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("The server deletes the session file.");
    expect(await focusInsideLayer(page)).toBe(true);
  });

  test("default button is No: No has the focus at open", async ({ page }) => {
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
  });

  test("Enter on No closes with no DELETE request, and focus returns to the opener", async ({ page }) => {
    const deletes = await recordDeletes(page);
    const opener = page.getByRole("button", { name: "Delete session", exact: true });
    await opener.click();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog", { name: DELETE_TITLE })).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(deletes).toEqual([]);
  });

  test("Yes sends exactly one DELETE request and closes", async ({ page }) => {
    const deletes = await recordDeletes(page);
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Yes", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog", { name: DELETE_TITLE })).toHaveCount(0);
    await expect.poll(() => deletes.length).toBe(1);
    // A second request would show here after a short wait.
    await page.waitForTimeout(300);
    expect(deletes.length).toBe(1);
  });

  test("Escape closes with no DELETE request, and focus returns to the opener", async ({ page }) => {
    const deletes = await recordDeletes(page);
    const opener = page.getByRole("button", { name: "Delete session", exact: true });
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog", { name: DELETE_TITLE })).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(deletes).toEqual([]);
  });

  test("a click on the overlay closes with no DELETE request", async ({ page }) => {
    const deletes = await recordDeletes(page);
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: DELETE_TITLE })).toBeVisible();
    // Kobalte arms its outside-click listener a moment after it opens. No has focus only once the
    // dialog is ready, so wait for that before the click (a click that comes too early is ignored).
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    await outsideClickIsArmed(page);
    // The corner is outside the centred dialog, so the click lands on the overlay.
    await page.mouse.click(5, 5);
    await expect(page.getByRole("alertdialog", { name: DELETE_TITLE })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(deletes).toEqual([]);
  });

  test("a double Enter on Yes sends exactly one DELETE request", async ({ page }) => {
    const deletes = await recordDeletes(page);
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Yes", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    // The second Enter lands on the opener after the first dialog closes. It may open the confirm again,
    // with No as the default, but it sends no second request.
    expect(deletes.length).toBe(1);
  });

  test("Enter and Space on the opener while the dialog is open do nothing", async ({ page }) => {
    const deletes = await recordDeletes(page);
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    // The modal hides the opener from the accessibility tree, so the locator must include hidden elements.
    // A script focus can reach the opener, although Tab cannot leave the dialog. The keys then act on it.
    const opener = page.getByRole("button", { name: "Delete session", exact: true, includeHidden: true });
    await opener.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.waitForTimeout(300);
    // Enter and Space never start a DELETE, and never stack a second dialog.
    expect(deletes).toEqual([]);
    expect(await page.getByRole("alertdialog", { name: DELETE_TITLE }).count()).toBeLessThanOrEqual(1);
  });

  test("focus trapped: Tab and Shift+Tab stay inside the dialog", async ({ page }) => {
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
  });

  test("typing and paste while open do not reach the composer", async ({ page }) => {
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    await expectComposerUntouched(page);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });

  test("visible focus: the focused No button has a 2px outline", async ({ page }) => {
    // Opened by the keyboard, so the focus ring is the keyboard one.
    await page.getByRole("button", { name: "Delete session", exact: true }).focus();
    await page.keyboard.press("Enter");
    const no = page.getByRole("button", { name: "No", exact: true });
    await expect(no).toBeFocused();
    expect(await outlineOf(no)).toBe("2px");
  });

  test("ArrowUp and ArrowDown: not applicable: a confirm has two buttons and no list", async () => {
    // Nothing to test: the confirm has no list.
  });

  test("Home and End: not applicable: a confirm has two buttons and no list", async () => {
    // Nothing to test: the confirm has no list.
  });

  test("a late history reply never replaces the open delete confirm", async ({ page }) => {
    // Opens the first session from the Sessions list, with its history reply held back.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/inv\/sessions\/[^/]+\/history/, async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.getByRole("option").nth(0)).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("ArrowDown"); // the filter has the focus at open; one ArrowDown enters the list
    await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true"); // ready for keys
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await page.getByRole("button", { name: "Delete session", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: DELETE_TITLE });
    await expect(dialog).toBeVisible();
    release();
    // The history page arrives and is shown behind the layer. The layer stays open and keeps the focus.
    await expect(page.getByText("History", { exact: true })).toHaveCount(1);
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
  });
});

test.describe("live status confirm", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("open: the live title and the cost text show, and the dialog has the focus", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: LIVE_TITLE });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(LIVE_BODY);
    expect(await focusInsideLayer(page)).toBe(true);
    expect(calls).toEqual([]);
  });

  test("default button is No: No has the focus at open, every time", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    expect(calls).toEqual([]);
  });

  test("Enter on No closes with no status request, and focus returns to the opener", async ({ page }) => {
    const calls = await mockAws(page);
    const opener = page.getByRole("button", { name: "Status", exact: true });
    await opener.click();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(calls).toEqual([]);
  });

  test("Yes sends exactly one status request with confirm, and opens the live view", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Status" })).toContainText("Source: live.");
    expect(calls).toEqual(["/api/inv/aws/status?confirm=1"]);
  });

  test("live off: Yes shows the not-read source and never Source: live", async ({ page }) => {
    const calls: string[] = [];
    await page.route(/\/api\/inv\/aws\//, async (route) => {
      const url = new URL(route.request().url());
      calls.push(url.pathname + url.search);
      const body = { ok: true, command: "status", source: "live", available: false, text: "Live status is off. Start the app with --live to read it." };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const view = page.getByRole("dialog", { name: "Status" });
    await expect(view).toContainText("Source: not read (no live data on this server).");
    await expect(view).not.toContainText("Source: live");
    expect(calls).toEqual(["/api/inv/aws/status?confirm=1"]);
  });

  test("Escape closes with no status request, and focus returns to the opener", async ({ page }) => {
    const calls = await mockAws(page);
    const opener = page.getByRole("button", { name: "Status", exact: true });
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(calls).toEqual([]);
  });

  test("nothing is remembered: after Yes, a second Status asks again and sends nothing until its own Yes", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    expect(calls).toEqual(["/api/inv/aws/status?confirm=1"]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    expect(calls).toHaveLength(1);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    expect(calls).toEqual(["/api/inv/aws/status?confirm=1", "/api/inv/aws/status?confirm=1"]);
  });

  test("Yes in one tab does not answer the dialog of another tab", async ({ page, context }) => {
    const calls = await mockAws(page);
    const other = await context.newPage();
    const otherCalls = await mockAws(other);
    await connect(other);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    expect(calls).toHaveLength(1);
    await other.bringToFront();
    await other.getByRole("button", { name: "Status", exact: true }).click();
    await expect(other.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    await expect(other.getByRole("button", { name: "No", exact: true })).toBeFocused();
    expect(otherCalls).toEqual([]);
    await other.close();
  });

  test("hostile text in the live view renders as text", async ({ page }) => {
    const calls: string[] = [];
    const hostile = "<img src=x onerror=alert(1)> live";
    await page.route(/\/api\/inv\/aws\/status/, async (route) => {
      const url = new URL(route.request().url());
      calls.push(url.pathname + url.search);
      const body = { ok: true, command: "status", source: "live", available: true, text: hostile };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const view = page.getByRole("dialog", { name: "Status" });
    await expect(view).toContainText(hostile);
    expect(calls).toEqual(["/api/inv/aws/status?confirm=1"]);
  });

  test("a click on the overlay closes with no status request", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    // Wait until the dialog is ready (No has focus): see the delete test above.
    await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
    await outsideClickIsArmed(page);
    await page.mouse.click(5, 5);
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(calls).toEqual([]);
  });

  test("focus trapped: Tab and Shift+Tab stay inside the dialog", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
  });

  test("typing and paste while open do not reach the composer", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expectComposerUntouched(page);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });

  test("visible focus: the focused No button has a 2px outline", async ({ page }) => {
    await mockAws(page);
    // Opened by the keyboard, so the focus ring is the keyboard one.
    await page.getByRole("button", { name: "Status", exact: true }).focus();
    await page.keyboard.press("Enter");
    const no = page.getByRole("button", { name: "No", exact: true });
    await expect(no).toBeFocused();
    expect(await outlineOf(no)).toBe("2px");
  });

  test("ArrowUp and ArrowDown: not applicable: a confirm has two buttons and no list", async () => {
    // Nothing to test: the confirm has no list.
  });

  test("Home and End: not applicable: a confirm has two buttons and no list", async () => {
    // Nothing to test: the confirm has no list.
  });
});

// ---------- The model Select ----------

test.describe("model select", () => {
  test.beforeEach(async ({ page }) => {
    await withExtraModels(page);
    await connect(page);
  });

  // Kobalte gives the Select trigger the button role. Its name is the label, then the chosen value.
  const trigger = (page: Page) => page.getByRole("button", { name: /^Model/ });

  test("open: Enter on the trigger opens the list with its options", async ({ page }) => {
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await optionHasFocus(page);
    await expect(page.getByRole("option", { name: /Second model/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Third model/ })).toBeVisible();
  });

  test("ArrowUp and ArrowDown move through the models and stop at both ends", async ({ page }) => {
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await optionHasFocus(page);
    const options = page.getByRole("option");
    const count = await options.count();
    expect(count).toBeGreaterThanOrEqual(3);
    // The list takes the keys once it has the highlight; wait for it before the first key.
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
    for (let i = 0; i < count + 2; i += 1) await page.keyboard.press("ArrowDown");
    await expect.poll(() => lastIsHighlighted(page)).toBe(true);
    for (let i = 0; i < count + 2; i += 1) await page.keyboard.press("ArrowUp");
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
  });

  test("Home and End jump to the first and the last model", async ({ page }) => {
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await optionHasFocus(page);
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
    await pressUntil(page, "End", lastIsHighlighted);
    await pressUntil(page, "Home", firstIsHighlighted);
  });

  test("Enter chooses the marked model, closes the list, and shows its label", async ({ page }) => {
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await optionHasFocus(page);
    // The list takes the keys once it has the highlight; wait for it before the first key.
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
    await pressUntil(page, "End", lastIsHighlighted);
    // Enter acts on the focused option: wait until the DOM focus is on the last one too (CI failed with the first model kept).
    await expect.poll(() => lastIsFocused(page)).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(trigger(page)).toContainText("Third model");
    await expect(trigger(page)).toBeFocused();
  });

  test("Escape closes the list without a change, and focus returns to the trigger", async ({ page }) => {
    const before = await trigger(page).textContent();
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await optionHasFocus(page);
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
    await pressUntil(page, "End", lastIsHighlighted);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await expect(trigger(page)).toHaveText(before ?? "");
  });

  test("focus trapped: not applicable: the model list is a popup, not a dialog; Tab leaves it", async () => {
    // Nothing to test here: the trap is a dialog rule (ADR 0040 D2). The list closes on Tab.
  });

  test("typing and paste do not reach the composer: not applicable: the list has no text input", async () => {
    // Nothing to test here: the list has no text input. The composer cases are in the dialog tests.
  });

  test("visible focus: the trigger has a 2px outline when focused", async ({ page }) => {
    await trigger(page).focus();
    await expect(trigger(page)).toBeFocused();
    expect(await outlineOf(trigger(page))).toBe("2px");
  });

  test("default button is No: not applicable: a Select has no default button", async () => {
    // Nothing to test here: a Select has no buttons.
  });
});

// ---------- The sessions List ----------

test.describe("sessions filter", () => {
  // A tag per test: the server keeps the sessions of earlier tests, so each filter needs its own words.
  let tag = "";
  test.beforeEach(async ({ page }) => {
    tag = Math.random().toString(36).slice(2, 10);
    await connect(page);
    await newSessionWithTurn(page, `alpha ${tag}`);
    await newSessionWithTurn(page, `beta ${tag}`);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
  });

  const filter = (page: Page) => page.getByRole("textbox", { name: "Filter sessions" });
  const rows = (page: Page) => page.getByRole("option");

  test("focus lands on the filter at open", async ({ page }) => {
    await expect(filter(page)).toBeFocused();
    expect(await focusInsideLayer(page)).toBe(true);
  });

  test("ArrowDown in the filter reaches the list", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).first()).toBeFocused();
  });

  test("a filtered Enter opens the session the filter shows", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await filter(page).fill(`beta ${tag}`);
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await expect(page.getByText(`beta ${tag}`).first()).toBeVisible();
  });

  test("Escape clears the filter first, the next Escape closes, and focus returns to the opener", async ({ page }) => {
    await filter(page).fill("zzz");
    await expect(page.getByText("No session matches the filter.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(filter(page)).toHaveValue("");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sessions", exact: true })).toBeFocused();
  });

  test("Escape in the list clears an active filter first, then the next Escape closes", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await filter(page).fill(`beta ${tag}`);
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(filter(page)).toHaveValue("");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
  });

  test("typing in the filter does not reach the composer", async ({ page }) => {
    await filter(page).fill("abc");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });
});

test.describe("sessions list", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
    await newSessionWithTurn(page, "first session");
    await newSessionWithTurn(page, "second session");
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
    // The filter has the focus at open. One ArrowDown moves it into the list, so the list cases below start there.
    await expect(page.getByRole("option").nth(1)).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("ArrowDown");
  });

  const rows = (page: Page) => page.getByRole("option");
  const marked = (page: Page) => page.locator('[role="option"][aria-selected="true"]');

  test("open: the list shows the sessions and the first row is marked", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(marked(page)).toHaveCount(1);
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
    expect(await focusInsideLayer(page)).toBe(true);
  });

  test("ArrowDown and ArrowUp move the mark and stop at both ends", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true"); // the list is ready for keys
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowUp");
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowUp");
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
  });

  test("Home and End jump to the first and the last row", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true"); // the list is ready for keys
    await page.keyboard.press("End");
    await expect(rows(page).last()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
  });

  test("Enter opens the marked session and closes the panel", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(rows(page).first()).toHaveAttribute("aria-selected", "true"); // the list is ready for keys
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
  });

  test("Escape closes the panel, and focus returns to the Sessions button", async ({ page }) => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sessions", exact: true })).toBeFocused();
  });

  test("focus trapped: Tab and Shift+Tab stay inside the panel", async ({ page }) => {
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
  });

  test("typing and paste while open do not reach the composer", async ({ page }) => {
    await expectComposerUntouched(page);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });

  test("visible focus: the marker of the marked row shows without colour", async ({ page }) => {
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(marked(page).getByText(">")).toBeVisible();
  });

  test("default button is No: not applicable: the list has no default button; Enter opens the mark", async () => {
    // Nothing to test here: the panel has no confirm. Enter is the Enter case above.
  });

  test("hostile session rows show ? for each control character and no markup", async ({ page }) => {
    await page.route(/\/api\/inv\/sessions(\?.*)?$/, async (route) => {
      const body = {
        ok: true,
        sessions: [
          {
            session_id: "1".repeat(32),
            model: `x ${ESC}[31mred <img src=x onerror="window.__pwned=1">`,
            created: 1,
            turns: 1,
            busy: false,
            title: `${ESC}[31mred <img src=x onerror="window.__pwned=1">`,
            preview: "",
          },
          {
            session_id: "2".repeat(32),
            model: `y ${RLO}evil`,
            created: 2,
            turns: 2,
            busy: false,
            // The server cuts titles to 60 characters; a longer one is refused by the client check (ADR 0040 D6).
            title: `${RLO}evil ${"q".repeat(50)}`,
            preview: "",
          },
        ],
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(rows(page).nth(1)).toBeVisible({ timeout: 10_000 });
    await expect(rows(page).first()).toContainText("?[31mred");
    expect(await page.locator('[role="option"] img').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    const text = await page.evaluate(() => document.body.textContent ?? "");
    expect(text).not.toContain(ESC);
    expect(text).not.toContain(RLO);
  });
});

// ---------- The AWS view panel (Runs, Cost, and Status after its confirm) ----------

test.describe("AWS view", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  const region = (page: Page) => page.getByRole("region", { name: "Result text" });
  const close = (page: Page) => page.getByRole("button", { name: "Close", exact: true });

  test("open: Runs shows the recorded label, and Close has the focus", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Runs" });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("recorded");
    await expect(close(page)).toBeFocused();
    expect(calls).toEqual(["/api/inv/aws/runs"]);
  });

  test("Cost opens with the recorded label and no confirm", async ({ page }) => {
    const calls = await mockAws(page);
    await page.getByRole("button", { name: "Cost", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Cost" })).toContainText("recorded");
    expect(calls).toEqual(["/api/inv/aws/cost"]);
  });

  test("focus trapped: Tab and Shift+Tab stay inside the panel", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    // Close has the focus after the open; the first Tab starts from there.
    await expect(close(page)).toBeFocused();
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await focusInsideLayer(page)).toBe(true);
    }
  });

  test("ArrowDown and ArrowUp scroll the text by one step", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await expect(region(page)).toBeVisible();
    await expect(close(page)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(region(page)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const down = await region(page).evaluate((el) => el.scrollTop);
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop)).toBeLessThan(down);
  });

  test("PageDown and PageUp scroll by one page", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await expect(close(page)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(region(page)).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
    await page.keyboard.press("PageUp");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("Home and End jump to the top and the bottom of the text", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await expect(close(page)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(region(page)).toBeFocused();
    await page.keyboard.press("End");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    await page.keyboard.press("Home");
    await expect.poll(() => region(page).evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("Enter on Close closes the panel, and focus returns to Runs", async ({ page }) => {
    await mockAws(page);
    const opener = page.getByRole("main").getByRole("button", { name: "Runs", exact: true });
    await opener.click();
    await expect(close(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Runs" })).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("Escape closes the panel, and focus returns to Runs", async ({ page }) => {
    await mockAws(page);
    const opener = page.getByRole("main").getByRole("button", { name: "Runs", exact: true });
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Runs" })).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("visible focus: Close has a 2px outline when focused", async ({ page }) => {
    await mockAws(page);
    // Opened by the keyboard, so the focus ring is the keyboard one.
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(close(page)).toBeFocused();
    expect(await outlineOf(close(page))).toBe("2px");
  });

  test("typing and paste while open do not reach the composer", async ({ page }) => {
    await mockAws(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await expectComposerUntouched(page);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });

  test("default button is No: not applicable: the AWS view has no confirm; Close has the focus at open", async () => {
    // Nothing to test here: no answer is asked. The open case checks that Close has the focus.
  });

  test("a late AWS reply never stacks on the open Status confirm", async ({ page }) => {
    const release = await holdRuns(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    release();
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog", { name: "Runs" })).toHaveCount(0);
    expect(await layers(page).count()).toBe(1);
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
  });

  test("Escape discards a pending AWS read, and no dialog opens after it", async ({ page }) => {
    const release = await holdRuns(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await page.keyboard.press("Escape");
    release();
    await page.waitForTimeout(300);
    expect(await layers(page).count()).toBe(0);
  });

  test("the Escape that closes a confirm does not discard a pending AWS read", async ({ page }) => {
    const release = await holdRuns(page);
    await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toHaveCount(0);
    release();
    // The read was not discarded, so its reply now opens the Runs view.
    await expect(page.getByRole("dialog", { name: "Runs" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Runs" })).toContainText("recorded");
  });
});

// ---------- The sessions load and a turn that runs ----------

test.describe("sessions load", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
    await newSessionWithTurn(page, "first session");
  });

  test("a late sessions load never stacks on the open Status confirm", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/inv\/sessions(\?.*)?$/, async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: LIVE_TITLE })).toBeVisible();
    release();
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog", { name: "Sessions" })).toHaveCount(0);
    expect(await layers(page).count()).toBe(1);
  });

  test("a failed sessions load opens no panel", async ({ page }) => {
    await page.route(/\/api\/inv\/sessions(\?.*)?$/, async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await page.waitForTimeout(300);
    expect(await layers(page).count()).toBe(0);
  });

  test("switching session while a turn runs is refused with the fixed text", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    // The turn request is held, so the turn stays running until it is released.
    await page.route(/\/api\/inv\/sessions\/[^/]+\/turns$/, async (route) => {
      await held;
      await route.abort();
    });
    const draft = page.getByLabel("Message", { exact: true });
    await draft.focus();
    await draft.pressSequentially("held turn");
    await Promise.all([page.waitForRequest(/\/turns$/), draft.press("Enter")]);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.getByRole("option").first()).toBeVisible({ timeout: 10_000 });
    // The filter has the focus at open: one ArrowDown moves it into the list.
    await page.keyboard.press("ArrowDown");
    // The list takes the keys once it has the highlight; wait for it before Enter.
    await expect.poll(() => firstIsHighlighted(page)).toBe(true);
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("A turn is running. Wait for it to end, or press Escape to cancel it.", { exact: true }),
    ).toBeVisible();
    release();
  });
});

// ---------- Hostile model list ----------

test("a hostile model list shows ? for each control character, and no markup", async ({ page }) => {
  await page.route(/\/api\/inv\/models$/, async (route) => {
    const body = {
      ok: true,
      models: [
        { id: "a", label: `one ${ESC}[31mred <img src=x onerror="window.__pwned=1">`, eval_status: "passed" },
        { id: "b", label: `two ${RLO}evil`, eval_status: "passed" },
      ],
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await connect(page);
  const trigger = page.getByRole("button", { name: /^Model/ });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await optionHasFocus(page);
  await expect(page.getByRole("option").first()).toContainText("one ?[31mred");
  await expect.poll(() => firstIsHighlighted(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(trigger).toContainText("one ?[31mred");
  expect(await page.locator('[role="option"] img').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  const text = await page.evaluate(() => document.body.textContent ?? "");
  expect(text).not.toContain(ESC);
  expect(text).not.toContain(RLO);
});

test("a model id with markup is never a selector: the choice shows and no element is added", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/\/api\/inv\/models$/, async (route) => {
    const body = {
      ok: true,
      models: [
        { id: "safe-one", label: "Safe one", eval_status: "passed" },
        { id: `"]<b>`, label: "Hostile id", eval_status: "passed" },
      ],
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await connect(page);
  const trigger = page.getByRole("button", { name: /^Model/ });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await optionHasFocus(page);
  await expect(page.getByRole("option", { name: /Hostile id/ })).toBeVisible();
  await expect.poll(() => firstIsHighlighted(page)).toBe(true);
  await page.keyboard.press("End");
  await expect.poll(() => lastIsHighlighted(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(trigger).toContainText("Hostile id");
  expect(await page.evaluate(() => document.querySelectorAll("b").length)).toBe(0);
  expect(errors).toEqual([]);
});

// Replay screen (ADR 0040 D2). Keyboard only after page.goto: Tab reaches the rows and the controls, and the keys
// act on the focused control. The timer runs on page.clock, so no case waits on real time.
const replayControl = (page: Page, name: string) =>
  page.getByRole("group", { name: "Replay controls" }).getByRole("button", { name, exact: true });
const replayRow = (page: Page, id: string) => page.getByRole("button", { name: new RegExp(`^${id}`) });
const replayHeading = (page: Page, id: string) => page.getByRole("heading", { name: `Replay of window ${id}` });

async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((n) => n === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the focus never reached the target");
}

/** Only one row is in the tab order, so Tab reaches the first row, and Down moves to the row named id. */
async function tabToRow(page: Page, id: string) {
  await tabTo(page, replayRow(page, "w01"));
  for (let i = 1; i < Number(id.slice(1)); i++) await page.keyboard.press("ArrowDown");
  await expect(replayRow(page, id)).toBeFocused();
}

test.describe("replay library", () => {
  test("open: Enter on the focused row opens the window and moves the focus to its heading", async ({ page }) => {
    await page.goto("/#/replay");
    await tabToRow(page, "w03");
    await page.keyboard.press("Enter");
    await expect(replayHeading(page, "w03")).toBeFocused();
    await expect(page).toHaveURL(/#\/replay\/w03$/);
  });

  test("open: Space on the focused row opens the window", async ({ page }) => {
    await page.goto("/#/replay");
    await tabToRow(page, "w02");
    await page.keyboard.press("Space");
    await expect(replayHeading(page, "w02")).toBeFocused();
  });

  test("ArrowDown and ArrowUp move the focus one row and stop at both ends", async ({ page }) => {
    await page.goto("/#/replay");
    await tabTo(page, replayRow(page, "w01"));
    await page.keyboard.press("ArrowUp");
    await expect(replayRow(page, "w01")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(replayRow(page, "w02")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(replayRow(page, "w03")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(replayRow(page, "w02")).toBeFocused();
  });

  test("Home and End jump to the first and the last row", async ({ page }) => {
    await page.goto("/#/replay");
    await tabToRow(page, "w03");
    await page.keyboard.press("End");
    await expect(replayRow(page, "w08")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(replayRow(page, "w01")).toBeFocused();
  });

  test("visible focus: the focused row has a 2px outline", async ({ page }) => {
    await page.goto("/#/replay");
    await tabTo(page, replayRow(page, "w01"));
    expect(await outlineOf(replayRow(page, "w01"))).toBe("2px");
  });
});

test.describe("replay player", () => {
  test("Tab order: All windows, then Play, then Step; Enter on Step reveals one item", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, page.getByRole("button", { name: "All windows" }));
    await page.keyboard.press("Tab");
    await expect(replayControl(page, "Play")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(replayControl(page, "Step")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("thread").locator("> *")).toHaveCount(2);
  });

  test("focus kept: a Step that turns disabled moves the focus to Restart", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, replayControl(page, "Step"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("thread").locator("> *")).toHaveCount(4);
    await expect(replayControl(page, "Restart")).toBeFocused();
  });

  test("Enter on Play runs the timer; Pause, focused by the app, stops it on Space", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-16T12:00:00Z") });
    await page.goto("/#/replay/w01");
    await expect(replayHeading(page, "w01")).toBeVisible(); // loaded first: a clock jump before the load would fire its timeout
    await page.clock.pauseAt(new Date("2026-12-16T13:00:00Z"));
    await tabTo(page, replayControl(page, "Play"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("thread").locator("> *")).toHaveCount(2);
    await page.clock.runFor(1200);
    await expect(page.getByTestId("thread").locator("> *")).toHaveCount(3);
    await expect(replayControl(page, "Pause")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("live")).toHaveText("Paused.");
    await expect(replayControl(page, "Play")).toBeFocused();
  });

  test("visible focus: a focused control has a 2px outline", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, replayControl(page, "Step"));
    expect(await outlineOf(replayControl(page, "Step"))).toBe("2px");
  });

  test("ArrowUp and ArrowDown: not applicable: the controls are buttons in a row, not a list", async () => {});

  test("Home and End: not applicable: the controls are buttons in a row, not a list", async () => {});

  test("hero: Enter on Replay an incident opens the first window", async ({ page }) => {
    await page.goto("/#/replay");
    await tabTo(page, page.getByRole("button", { name: "Replay an incident" }));
    await page.keyboard.press("Enter");
    await expect(replayHeading(page, "w01")).toBeFocused();
  });
});

test.describe("replay tool card and evidence", () => {
  test("Enter and Space toggle a tool card, and the focus stays on it", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, replayControl(page, "Show all"));
    await page.keyboard.press("Enter");
    const card = page.getByRole("button", { name: /^t1 window_overview/ });
    await tabTo(page, card);
    await page.keyboard.press("Space");
    await expect(card).toHaveAttribute("aria-expanded", "true");
    await expect(card).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(card).toHaveAttribute("aria-expanded", "false");
    await expect(card).toBeFocused();
  });

  test("Enter on a cite chip shows its evidence and marks the chip pressed", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, replayControl(page, "Show all"));
    await page.keyboard.press("Enter");
    const chip = page.getByRole("button", { name: "Show evidence t1 for number 1", exact: true });
    await tabTo(page, chip);
    await page.keyboard.press("Enter");
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("evidence")).toBeVisible();
  });

  test("the evidence region is a focus stop and shows a ring", async ({ page }) => {
    await page.goto("/#/replay/w01");
    await tabTo(page, replayControl(page, "Show all"));
    await page.keyboard.press("Enter");
    await tabTo(page, page.getByRole("button", { name: "Show evidence t1 for number 1", exact: true }));
    await page.keyboard.press("Enter");
    const region = page.getByRole("region", { name: "Rows of tool result t1" });
    await tabTo(page, region);
    const ring = await region.evaluate((el) => {
      const s = getComputedStyle(el);
      return s.boxShadow !== "none" || s.outlineStyle !== "none";
    });
    expect(ring).toBe(true);
  });

  test("ArrowDown, ArrowUp, Home and End: not applicable: a tool card and a chip are single buttons", async () => {});
});

// ---------- The Runs screen (ADR 0040 D2) ----------

const RUNS_ROWS = (page: Page) => page.getByRole("list", { name: "Run list" }).getByRole("button");

/** Tab until the target has the focus (the same rule as the Replay cases above). */
async function tabToTarget(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((n) => n === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the focus never reached the target");
}

test.describe("runs screen", () => {
  test("run list: Down, Up, Home and End move the focus and stop at both ends", async ({ page }) => {
    await page.goto("/#/runs");
    const rows = RUNS_ROWS(page);
    await expect(rows.first()).toBeVisible();
    await tabToTarget(page, rows.first());
    await page.keyboard.press("ArrowUp");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(rows.first()).toBeFocused();
  });

  test("run list: Enter opens the focused run and moves the focus to its heading", async ({ page }) => {
    await page.goto("/#/runs");
    const rows = RUNS_ROWS(page);
    await tabToTarget(page, rows.first());
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("facts").getByRole("heading", { level: 3 })).toBeFocused();
    await expect(page).toHaveURL(/#\/runs\/[^/]+$/);
  });

  test("group tabs: Enter and Space switch the group and set aria-pressed", async ({ page }) => {
    await page.goto("/#/runs");
    const launch = page.getByRole("button", { name: /^Launch Day \(/ });
    await tabToTarget(page, launch);
    await page.keyboard.press("Enter");
    await expect(launch).toHaveAttribute("aria-pressed", "true");
    const e1 = page.getByRole("button", { name: /^E1 windows \(/ });
    await tabToTarget(page, e1);
    await page.keyboard.press("Space");
    await expect(e1).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("list", { name: "Run list" }).getByRole("button").first()).toContainText("w01");
  });

  test("the chart's data table: Enter and Space open and close the details", async ({ page }) => {
    await page.goto("/#/runs");
    const summary = page.getByText("Data table of the chart");
    await tabToTarget(page, summary);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("table")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByRole("table")).toBeHidden();
  });

  test("Open replay: Tab to the button, Enter opens the replay of the window", async ({ page }) => {
    await page.goto("/#/runs/w02");
    const open = page.getByTestId("facts").getByRole("button", { name: "Open replay", exact: true });
    await tabToTarget(page, open);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/replay\/w02$/);
    await expect(page.getByRole("heading", { name: "Replay of window w02" })).toBeVisible();
  });

  test("ArrowLeft and ArrowRight: not applicable: the group buttons are plain buttons, not a tab list", async () => {
    // Nothing to test here: each group is a toggle button (aria-pressed), so the arrows do not move between groups.
  });

  test("Home and End on the group buttons: not applicable: the group buttons are not a list", async () => {
    // Nothing to test here: the run list has the Home and End keys (above); the group buttons do not.
  });

  test("Escape: not applicable: the Runs screen has no dialog or popup to close", async () => {
    // Nothing to test here: the screen has no layer.
  });
});
