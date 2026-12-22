import { expect, test, type Locator, type Page } from "@playwright/test";
import { connect, mockAws, newSessionWithTurn, withExtraModels } from "./helpers";

// Card 21.20b. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The command palette
// (Ctrl+K, Cmd+K and the Commands button) against the real server with the fake model. The AWS reads are
// answered by page.route (helpers.ts). Idea source: https://opencode.ai/docs (commands, command palette).

const PALETTE = "Commands";
const ESC = "\u001b";
const RLO = "‮";

/** Takes the focus off the composer (the page keeps no field focused). */
async function blurComposer(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** The footer notice. The page has a second, empty status region for screen readers, so only a filled one counts. */
function notice(page: Page): Locator {
  return page.getByRole("status").filter({ hasText: /\S/ });
}

function palette(page: Page): Locator {
  return page.getByRole("dialog", { name: PALETTE });
}

/** True when the focus is inside a dialog or an alert dialog. */
async function focusInsideLayer(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'));
}

/** Typing and paste while a layer is open must not change the composer (the same rule as keyboard.spec.ts). */
async function expectComposerUntouched(page: Page): Promise<void> {
  await expect.poll(() => focusInsideLayer(page)).toBe(true);
  await page.keyboard.type("typedwhileopen");
  await page.keyboard.insertText("pastedwhileopen");
  await expect.poll(() => focusInsideLayer(page)).toBe(true);
}

/** A command-line request counter: the number of requests to the API whose path ends with the suffix. */
function countRequests(page: Page, suffix: string): { count: () => number } {
  let total = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith(suffix)) total += 1;
  });
  return { count: () => total };
}

test("Ctrl+K from the composer opens the palette with the filter focused, and keeps the draft", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.fill("keep me");
  await draft.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(page.getByLabel("Filter commands")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(draft).toHaveValue("keep me");
  await expect(draft).toBeFocused();
});

test("Ctrl+K from the page, with no field focused, opens the palette", async ({ page }) => {
  await connect(page);
  await blurComposer(page);
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(page.getByLabel("Filter commands")).toBeFocused();
});

test("Meta+K opens the palette too", async ({ page }) => {
  await connect(page);
  await blurComposer(page);
  await page.keyboard.press("Meta+k");
  await expect(palette(page)).toBeVisible();
});

test("the Commands button opens the palette, and focus goes back to the button", async ({ page }) => {
  await connect(page);
  const button = page.getByRole("button", { name: "Commands (Ctrl+K)" });
  await button.click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("typing filters the commands by name, and a row shows its argument hint", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").pressSequentially("mo");
  await expect(palette(page).getByRole("option")).toHaveCount(1);
  await expect(palette(page).getByRole("option", { name: /^\/model <name>/ })).toBeVisible();
  await page.getByLabel("Filter commands").fill("zebra");
  await expect(palette(page).getByText("No command matches the filter.")).toBeVisible();
  await expect(palette(page).getByRole("option")).toHaveCount(0);
});

test("ArrowDown from the filter reaches the list, and Up, Down, Home and End stop at both ends", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").press("ArrowDown");
  await expect(palette(page).getByRole("option", { name: /^\/model/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(palette(page).getByRole("option", { name: /^\/model/ })).toBeFocused();
  // End lands on the last row, which is the last template (card 21.20p): /theme is the last built-in.
  await page.keyboard.press("End");
  await expect(palette(page).getByRole("option", { name: /^\/cost-recent/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(palette(page).getByRole("option", { name: /^\/cost-recent/ })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(palette(page).getByRole("option", { name: /^\/model/ })).toBeFocused();
});

test("Enter on new runs the command and closes the palette", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("new");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(palette(page)).toHaveCount(0);
  // Focus goes back to the opener, the Commands button, because the command opened no other layer.
  await expect(page.getByRole("button", { name: "Commands (Ctrl+K)" })).toBeFocused();
});

test("Enter on model puts /model in the composer, and the composer has the focus", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("model");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(palette(page)).toHaveCount(0);
  const draft = page.getByLabel("Message");
  await expect(draft).toHaveValue("/model ");
  await expect(draft).toBeFocused();
  // The cursor is at the end: the next typed text follows the command.
  await page.keyboard.type("m-x");
  await expect(draft).toHaveValue("/model m-x");
});

test("Escape clears the filter first, then closes; focus returns to the composer", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.press("Control+k");
  await page.getByLabel("Filter commands").fill("cost");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeVisible();
  await expect(page.getByLabel("Filter commands")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(draft).toBeFocused();
});

test("Escape in the list clears the filter first, then closes", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("cost");
  await page.getByLabel("Filter commands").press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Filter commands")).toHaveValue("");
  await expect(palette(page)).toBeVisible();
  await page.getByLabel("Filter commands").press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
});

test("Tab and Shift+Tab stay inside the palette", async ({ page }) => {
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Tab");
    expect(await focusInsideLayer(page)).toBe(true);
  }
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Shift+Tab");
    expect(await focusInsideLayer(page)).toBe(true);
  }
});

test("a second Ctrl+K while the palette is open opens no second layer", async ({ page }) => {
  await connect(page);
  await blurComposer(page);
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: PALETTE })).toBeVisible();
});

test("Ctrl+K during the live status confirm or the sessions panel does nothing", async ({ page }) => {
  await mockAws(page);
  await connect(page);
  await page.getByRole("button", { name: "Status", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Live status" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("alertdialog", { name: "Live status" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sessions", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
});

test("IME: a Ctrl+K keydown during a composition does not open the palette and does not touch the draft", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.fill("compose");
  await page.evaluate(() => {
    const el = document.getElementById("draft");
    el?.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, isComposing: true, bubbles: true }));
  });
  await expect(palette(page)).toHaveCount(0);
  await expect(draft).toHaveValue("compose");
  // Browsers that report only the legacy key code: keyCode 229 with the chord, and no isComposing flag.
  await page.evaluate(() => {
    const el = document.getElementById("draft");
    const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true });
    Object.defineProperty(event, "keyCode", { get: () => 229 });
    el?.dispatchEvent(event);
  });
  await expect(palette(page)).toHaveCount(0);
  await expect(draft).toHaveValue("compose");
});

test("typing and paste while the palette is open do not reach the composer", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.fill("untouched");
  await draft.press("Control+k");
  await expectComposerUntouched(page);
  // The filter holds the typed text, so the first Escape clears it and the second closes the palette.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(draft).toHaveValue("untouched");
});

test("/export with no session open shows its notice, and sends no request and no download", async ({ page }) => {
  await connect(page);
  const requests = countRequests(page, "/api/inv/sessions");
  const turns = countRequests(page, "/turns");
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("export");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(notice(page)).toContainText("There is no session to export.");
  await expect(palette(page)).toHaveCount(0);
  expect(requests.count()).toBe(0);
  expect(turns.count()).toBe(0);
  expect(downloads).toBe(0);
});

test("a typed /export with no session open shows the notice and sends no turn", async ({ page }) => {
  await connect(page);
  const turns = countRequests(page, "/turns");
  const draft = page.getByLabel("Message");
  await draft.pressSequentially("/export");
  await draft.press("Enter");
  await expect(notice(page)).toContainText("There is no session to export.");
  await expect(draft).toHaveValue("");
  expect(turns.count()).toBe(0);
});

test("a typed unknown command shows the unknown notice, and a typed /help shows its notice; neither is sent", async ({ page }) => {
  await connect(page);
  const turns = countRequests(page, "/turns");
  const draft = page.getByLabel("Message");
  await draft.pressSequentially("/zzz");
  await draft.press("Enter");
  await expect(notice(page)).toContainText("Unknown command. Press Ctrl+K to see the commands.");
  // The unknown command is not lost: its text stays in the draft.
  await expect(draft).toHaveValue("/zzz");
  await draft.fill("");
  await draft.pressSequentially("/help");
  await draft.press("Enter");
  await expect(notice(page)).toContainText("Press Ctrl+K for the command list.");
  expect(turns.count()).toBe(0);
});

test("a typed /model with a name chooses that model; an unknown name gives the fixed notice", async ({ page }) => {
  await withExtraModels(page);
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.pressSequentially("/model e2e-second");
  await draft.press("Enter");
  await expect(page.locator("#model-trigger")).toContainText("Second model");
  await draft.pressSequentially("/model no-such-model");
  await draft.press("Enter");
  await expect(notice(page)).toContainText("No such model.");
});

test("a typed /delete with no session open gives the notice and opens no confirm", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.pressSequentially("/delete");
  await draft.press("Enter");
  await expect(notice(page)).toContainText("There is no session to delete.");
  await expect(page.getByRole("alertdialog", { name: "Delete this session?" })).toHaveCount(0);
});

test("Delete from the palette, with a session open, asks first and the default answer is No", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "palette delete");
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("delete");
  await page.getByLabel("Filter commands").press("Enter");
  const confirm = page.getByRole("alertdialog", { name: "Delete this session?" });
  await expect(confirm).toBeVisible();
  await expect(page.getByRole("button", { name: "No", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  // The confirm recorded the Commands button as its opener, so the focus returns there.
  await expect(page.getByRole("button", { name: "Commands (Ctrl+K)" })).toBeFocused();
});

test("the palette and its rows show no request to AWS", async ({ page }) => {
  const calls = await mockAws(page);
  await connect(page);
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  expect(calls).toEqual([]);
});

// Review fix (card 21.20b): a palette command with an argument never replaces a typed message.
test("Ctrl+K and /model over an empty draft puts /model in the composer", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.press("Control+k");
  await page.getByLabel("Filter commands").fill("model");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(draft).toHaveValue("/model ");
  await expect(draft).toBeFocused();
});

test("a draft that is only a command is replaced by /model", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.fill("/ne");
  await draft.press("Control+k");
  await page.getByLabel("Filter commands").fill("model");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(draft).toHaveValue("/model ");
  await expect(draft).toBeFocused();
});

test("a typed message is kept, and the notice says to clear it first", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.fill("a real message");
  await draft.press("Control+k");
  await page.getByLabel("Filter commands").fill("model");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(notice(page)).toContainText("Clear the message first, then choose /model");
  await expect(draft).toHaveValue("a real message");
  await expect(draft).toBeFocused();
  await expect(palette(page)).toHaveCount(0);
});

// Review fix: a lone "/" and Enter opens the palette (the accepted choice, card 21.20b).
test("a lone slash and Enter opens the palette", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message");
  await draft.pressSequentially("/");
  await draft.press("Enter");
  await expect(palette(page)).toBeVisible();
  await expect(draft).toHaveValue("");
});
