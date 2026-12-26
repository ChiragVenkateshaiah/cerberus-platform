import type { Page } from "@playwright/test";
import { connect } from "./helpers";
import { expect, test } from "./fixtures";

// Card 21.20r, web side. The import dialog of the web console: one export file is picked, read in the page, and shown
// read only. Runs against the real server with the fake model (make web-e2e). The file is never sent: a request
// counter runs during each pick, and it must see no /api/ call. Each case that needs no check says so in its name.

const ESC = "\u001b";
const DIALOG = "Import a session file";
const BANNER = "Imported file, read only, not a live session";
const FILE_NAME = "cerberus-export-01234567-20261220T143005Z.txt";
// The export grammar (client-core export.ts): the head, the items, and the end line.
const HEAD = "Cerberus console export\nDate (UTC): 2026-12-20T14:30:05Z\nModel: Fake model\nSession: 01234567\nTurns: 1\n\n";
const GOOD = `${HEAD}you: hello from the file\nassistant: an answer from the file\nend of export\n`;

const dialog = (page: Page) => page.getByRole("dialog", { name: DIALOG });
const picker = (page: Page) => page.getByLabel("Export file");

/** True when the focus is inside a dialog or an alert dialog. */
async function focusInsideLayer(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'));
}

/** Opens the dialog from the palette, the way a user does: the Commands button, then "import", then Enter. */
async function openImport(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  await page.getByLabel("Filter commands").fill("import");
  await page.getByLabel("Filter commands").press("Enter");
  await expect(dialog(page)).toBeVisible();
}

/** Picks one file in the dialog. The name is a fixed export name; the bytes are the text given. */
async function pick(page: Page, text: string): Promise<void> {
  await picker(page).setInputFiles({ name: FILE_NAME, mimeType: "text/plain", buffer: Buffer.from(text, "utf8") });
}

/** Counts EVERY request the page makes while a file is picked and shown (data: and blob: URLs are not network). */
function apiRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return;
    seen.push(url);
  });
  return seen;
}

test.describe("import dialog", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("open: the palette command opens the dialog, and the file input has the focus", async ({ page }) => {
    await openImport(page);
    await expect(picker(page)).toBeFocused();
    expect(await focusInsideLayer(page)).toBe(true);
  });

  test("Escape closes the dialog, and focus returns to the Commands button", async ({ page }) => {
    await openImport(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Commands (Ctrl+K)" })).toBeFocused();
  });

  test("focus trapped: Tab and Shift+Tab stay inside the dialog", async ({ page }) => {
    await openImport(page);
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
    await openImport(page);
    await expect.poll(() => focusInsideLayer(page)).toBe(true);
    await page.keyboard.type("typedwhileopen");
    await page.keyboard.insertText("pastedwhileopen");
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  });

  test("a valid file is shown read only: the banner, the transcript, and no composer, retry or send", async ({ page }) => {
    await openImport(page);
    const requests = apiRequests(page);
    await pick(page, GOOD);
    const shown = dialog(page);
    await expect(shown.getByText(BANNER)).toBeVisible();
    await expect(shown.getByRole("log", { name: "Timeline" })).toContainText("hello from the file");
    await expect(shown.getByRole("log", { name: "Timeline" })).toContainText("an answer from the file");
    await expect(shown.getByLabel("Message")).toHaveCount(0);
    await expect(shown.getByRole("button", { name: /Send|Retry/ })).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test("a refused file shows its fixed notice and no transcript", async ({ page }) => {
    await openImport(page);
    const requests = apiRequests(page);
    await pick(page, GOOD.replace("Cerberus console export", "Cerberus console export v2"));
    await expect(dialog(page).getByRole("status").filter({ hasText: "Line 1 is not the expected header." })).toBeVisible();
    await expect(dialog(page).getByText(BANNER)).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test("a control character in the file is refused with a line notice, and the file text is not shown", async ({ page }) => {
    await openImport(page);
    await pick(page, GOOD.replace("hello from the file", `hello${ESC}[31m from the file`));
    await expect(dialog(page).getByRole("status").filter({ hasText: "Line 7 has a character this reader refuses." })).toBeVisible();
    await expect(dialog(page).getByText("hello")).toHaveCount(0);
  });

  test("markup in a message shows as text and runs nothing", async ({ page }) => {
    await openImport(page);
    await pick(page, GOOD.replace("hello from the file", "<img src=x onerror=window.__ran=1>"));
    const log = dialog(page).getByRole("log", { name: "Timeline" });
    await expect(log).toContainText("<img src=x onerror=window.__ran=1>");
    expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran ?? 0)).toBe(0);
    expect(await log.locator("img").count()).toBe(0);
  });

  test("the file is cleared when the dialog closes, so the next open starts with nothing picked", async ({ page }) => {
    await openImport(page);
    await pick(page, GOOD);
    await expect(dialog(page).getByText(BANNER)).toBeVisible();
    await page.keyboard.press("Escape");
    await openImport(page);
    await expect(dialog(page).getByText(BANNER)).toHaveCount(0);
    await expect(dialog(page).getByText("Choose an export file. Nothing is sent.")).toBeVisible();
  });

  test("the loading text shows while the file is read, and clears when the file is shown", async ({ page }) => {
    await openImport(page);
    // The read waits until the test releases it, so the loading text can be seen.
    await page.evaluate(() => {
      const holder = window as unknown as { __releaseRead?: () => void };
      const original = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function (this: Blob) {
        return new Promise((resolve) => {
          holder.__releaseRead = () => resolve(original.call(this));
        });
      };
    });
    await pick(page, GOOD);
    await expect(dialog(page).getByRole("status").filter({ hasText: "Reading the file..." })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __releaseRead?: () => void }).__releaseRead?.());
    await expect(dialog(page).getByText(BANNER)).toBeVisible();
    await expect(dialog(page).getByText("Reading the file...")).toHaveCount(0);
  });

  test("an imported tool block shows its result and no arguments line", async ({ page }) => {
    await openImport(page);
    await pick(page, `${HEAD}you: find the runs\ntool call: search_runs\ntool search_runs: ok, 42 chars\nend of export\n`);
    const log = dialog(page).getByRole("log", { name: "Timeline" });
    await log.getByRole("button", { name: /Tool search_runs/ }).click();
    await expect(log).toContainText("result: 42 chars");
    await expect(log).not.toContainText("arguments:");
  });
});

// B2 and B9 (docs/guides/m1-verification.md): the status line labels a note as a note, and a refusal as an error.
test.describe("status line labels", () => {
  test.beforeEach(async ({ page }) => {
    await connect(page);
  });

  test("before the first turn the context meter says no turn yet", async ({ page }) => {
    await expect(page.getByText("context: no turn yet")).toBeVisible();
  });

  test("a refused command shows the error label, and a note shows the note label", async ({ page }) => {
    await page.getByLabel("Message", { exact: true }).fill("/model no-such-model");
    await page.getByLabel("Message", { exact: true }).press("Enter");
    await expect(page.getByText("error: No such model.")).toBeVisible();
    await page.getByLabel("Message", { exact: true }).fill("/help");
    await page.getByLabel("Message", { exact: true }).press("Enter");
    await expect(page.getByText(/^note: Press Ctrl\+K/)).toBeVisible();
  });
});
