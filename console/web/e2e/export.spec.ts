import { readFileSync } from "node:fs";
import { expect, test, type Download, type Locator, type Page } from "@playwright/test";
import { connect, FAKE_REPLY, newSessionWithTurn } from "./helpers";

// Card 21.20c. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The Export and Retry
// buttons against the real server with the fake model. The download is a Blob: this test settles whether the
// CSP and Trusted Types let it through (ADR 0040 D6). If it fails, the download is not weakened: report it.
// Idea source: https://opencode.ai/docs (share/export sessions, retry).

const FILE = /^cerberus-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.txt$/;

/** The footer notice. The page has a second, empty status region for screen readers, so only a filled one counts. */
function notice(page: Page): Locator {
  return page.getByRole("status").filter({ hasText: /\S/ });
}

/** The number of turn requests the page sent (a Retry or a message is one turn). */
function countTurns(page: Page): { count: () => number } {
  let turns = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/turns")) turns += 1;
  });
  return { count: () => turns };
}

/** The text of a download, read from the file the browser saved. */
async function contentOf(download: Download): Promise<string> {
  const path = await download.path();
  if (path === null) throw new Error("the download has no file");
  return readFileSync(path, "utf8");
}

test("Export downloads one text file with the session, once per click, and returns the focus to the composer", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "export this line");
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  await exportButton.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => downloads.length).toBe(1);
  await expect(page.getByRole("status").filter({ hasText: "Export started: cerberus-export-" })).toHaveCount(1);
  const first = downloads[0];
  expect(first).toBeDefined();
  expect(first?.suggestedFilename()).toMatch(FILE);
  const text = await contentOf(first as Download);
  expect(text.startsWith("Cerberus console export\n")).toBe(true);
  expect(text).toContain("you: export this line\n");
  expect(text).toContain(`assistant: ${FAKE_REPLY}`);
  expect(text).toContain("tool call: runs\n");
  expect(text.endsWith("end of export\n")).toBe(true);
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
});

test("Export with a mouse click starts one download", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "one click");
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect.poll(() => downloads.length).toBe(1);
  await page.waitForTimeout(300);
  expect(downloads).toHaveLength(1);
});

test("Export with no session open shows the notice and downloads nothing", async ({ page }) => {
  await connect(page);
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(notice(page)).toContainText("There is no session to export.");
  expect(downloads).toBe(0);
});

test("the hostile text of a session is masked and never changes the file", async ({ page }) => {
  await connect(page);
  // A 12-digit id and an ARN are masked by the server, and the export masks them again.
  await newSessionWithTurn(page, "acct 123456789012 arn:aws:iam::123456789012:role/ops <img src=x onerror=alert(1)>");
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect.poll(() => downloads.length).toBe(1);
  const download = downloads[0] as Download;
  expect(download.suggestedFilename()).toMatch(FILE);
  const text = await contentOf(download);
  expect(text).not.toContain("123456789012");
  expect(text).not.toContain("arn:aws");
  expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  expect(text).toContain("<img src=x onerror=alert(1)>");
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? 0)).toBe(0);
});

test("Retry sends the last message again as one new turn", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "try again");
  const turns = countTurns(page);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => turns.count()).toBe(1);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByRole("log", { name: "Timeline" }).getByText("try again", { exact: true })).toHaveCount(2);
  expect(turns.count()).toBe(1);
});

test("Retry with no session shows its notice and sends no turn", async ({ page }) => {
  await connect(page);
  const turns = countTurns(page);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(notice(page)).toContainText("No message to send again. Send a message first.");
  expect(turns.count()).toBe(0);
});

test("a typed /export and /retry run the same actions as the buttons", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "typed command");
  const draft = page.getByLabel("Message", { exact: true });
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await draft.pressSequentially("/export");
  await draft.press("Enter");
  await expect.poll(() => downloads.length).toBe(1);
  await expect(draft).toHaveValue("");
  const turns = countTurns(page);
  await draft.pressSequentially("/retry");
  await draft.press("Enter");
  await expect.poll(() => turns.count()).toBe(1);
});
