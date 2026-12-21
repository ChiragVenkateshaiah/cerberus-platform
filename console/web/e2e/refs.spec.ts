import { expect, test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { blockingViolations, connect, TOKEN_FILE } from "./helpers";

// Card 21.20f, slice S4. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The `@` completion
// list of the composer, and the ref chips and lines of a sent message. The real server runs the fake model; the
// session list, the turn reply and the event stream are answered here (page.route), so the refs are known.
// Idea source: OpenCode `@` references (https://github.com/anomalyco/opencode), ideas only; the code is ours.

// Three session ids: 32 lowercase hex digits each, as the schema asks.
const ALPHA = "1".repeat(32);
const BETA = "2".repeat(32);
const GAMMA = "3".repeat(32);
const SESSIONS = [
  { session_id: ALPHA, model: "fake-model", created: 300, turns: 1, busy: false, title: "Alpha run", preview: "" },
  { session_id: BETA, model: "fake-model", created: 200, turns: 2, busy: false, title: "Beta run", preview: "" },
  { session_id: GAMMA, model: "fake-model", created: 100, turns: 0, busy: false, title: "Gamma run", preview: "" },
];
const LIST = "Sessions to reference";
const BAD_REF = "An evidence reference could not be resolved. Nothing was sent.";
const DONE = [
  'id: 1\nevent: turn_started\ndata: {"seq":1,"type":"turn_started","turn":1,"model":"fake-model"}\n\n',
  'id: 2\nevent: turn_done\ndata: {"seq":2,"type":"turn_done","turn":1,"text":"ok","model_calls":1}\n\n',
].join("");

async function answer(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/**
 * Answers the session calls of the page. The list has three sessions; the turn reply carries `refs` (or 422 with
 * bad_ref). Every message the page sends is recorded, and so is each cancel. Other calls go to the real server.
 */
async function serveRefs(page: Page, turn: { status?: number; refs?: unknown[] } = {}) {
  const seen = { messages: [] as string[], cancels: 0 };
  await page.route(/\/api\/inv\/sessions/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/inv/sessions") {
      return answer(route, 200, { ok: true, sessions: SESSIONS });
    }
    if (request.method() === "POST" && path === "/api/inv/sessions") {
      return answer(route, 201, { ok: true, session_id: ALPHA, model: "fake-model" });
    }
    if (request.method() === "POST" && path.endsWith("/turns")) {
      seen.messages.push(((request.postDataJSON() ?? {}) as { message?: string }).message ?? "");
      // The server text is never shown: the client keeps only the fixed text of the code.
      if (turn.status === 422) return answer(route, 422, { ok: false, error: "bad_ref", text: "server text" });
      return answer(route, 202, { ok: true, turn: 1, refs: turn.refs ?? [] });
    }
    if (request.method() === "POST" && path.endsWith("/cancel")) {
      seen.cancels += 1;
      return answer(route, 202, { ok: true, turn: 1 });
    }
    if (request.method() === "GET" && path.endsWith("/events")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: DONE });
    }
    return route.fallback();
  });
  return seen;
}

const draftOf = (page: Page) => page.getByLabel("Message", { exact: true });
const listOf = (page: Page) => page.getByRole("listbox", { name: LIST });

/** The text of the marked row, read now from the textarea. Null when no row is marked. */
async function markedRow(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const id = document.getElementById("draft")?.getAttribute("aria-activedescendant");
    return id ? (document.getElementById(id)?.textContent ?? null) : null;
  });
}

/** Types `@` in an empty draft and waits for the list. */
async function openList(page: Page): Promise<void> {
  await draftOf(page).pressSequentially("@");
  await expect(listOf(page)).toBeVisible();
}

// The Trusted Types and CSP guard of e2e/fixtures.ts is not used here: a 422 answer is a browser console error.
// The browser log lines of a failed request are not page errors, so they are left out of the check below.
function watch(page: Page): { problems: string[]; dialogs: string[] } {
  const problems: string[] = [];
  const dialogs: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(`console: ${m.text()}`);
  });
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  return { problems, dialogs };
}

test("@ opens the list with the sessions, and the textarea names it", async ({ page }) => {
  const { problems, dialogs } = watch(page);
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await expect(page.getByRole("option")).toHaveCount(3);
  await expect(draftOf(page)).toBeFocused();
  await expect(draftOf(page)).toHaveAttribute("aria-expanded", "true");
  await expect(draftOf(page)).toHaveAttribute("aria-controls", "refs-list");
  expect(await blockingViolations(page)).toEqual([]);
  expect(problems).toEqual([]);
  expect(dialogs).toEqual([]);
});

test("typing filters the list; a name with no match shows the fixed empty text", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await draftOf(page).pressSequentially("bet");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option")).toContainText("Beta run");
  await draftOf(page).pressSequentially("zzz");
  await expect(page.getByText("No session matches.", { exact: true })).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(0);
});

test("Up, Down, Home and End move the mark and stop at both ends (live reads)", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await expect.poll(() => markedRow(page)).toContain("Alpha run");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => markedRow(page)).toContain("Beta run");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => markedRow(page)).toContain("Gamma run");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => markedRow(page)).toContain("Gamma run");
  await page.keyboard.press("Home");
  await expect.poll(() => markedRow(page)).toContain("Alpha run");
  await page.keyboard.press("End");
  await expect.poll(() => markedRow(page)).toContain("Gamma run");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => markedRow(page)).toContain("Beta run");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => markedRow(page)).toContain("Alpha run");
  await expect(draftOf(page)).toBeFocused();
});

test("Enter inserts the marked session as @run:<id> and a space, and closes the list", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await page.keyboard.press("Enter");
  await expect(draftOf(page)).toHaveValue(`@run:${ALPHA} `);
  await expect(listOf(page)).toHaveCount(0);
  await expect(draftOf(page)).toBeFocused();
});

test("Tab inserts the marked session, and does not move the focus", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => markedRow(page)).toContain("Beta run");
  await page.keyboard.press("Tab");
  await expect(draftOf(page)).toHaveValue(`@run:${BETA} `);
  await expect(draftOf(page)).toBeFocused();
});

test("a complete typed ref does not open the list, and Enter sends it unchanged", async ({ page }) => {
  const seen = await serveRefs(page);
  await connect(page);
  const typed = `see @run:${ALPHA}`;
  await draftOf(page).fill(typed);
  await expect(listOf(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => seen.messages).toEqual([typed]);
  await expect(draftOf(page)).toHaveValue("");
});

test("Escape closes the list, keeps the draft and the focus, and cancels nothing", async ({ page }) => {
  const seen = await serveRefs(page);
  await connect(page);
  await openList(page);
  await draftOf(page).pressSequentially("be");
  await expect(listOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listOf(page)).toHaveCount(0);
  await expect(draftOf(page)).toHaveValue("@be");
  await expect(draftOf(page)).toBeFocused();
  await page.waitForTimeout(200);
  expect(seen.cancels).toBe(0);
});

test("a click on a row inserts that session and keeps the focus", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  await page.getByRole("option", { name: /Gamma run/ }).click();
  await expect(draftOf(page)).toHaveValue(`@run:${GAMMA} `);
  await expect(draftOf(page)).toBeFocused();
  await expect(listOf(page)).toHaveCount(0);
});

test("a sent message shows its ref chips and resolved lines as text", async ({ page }) => {
  const { problems, dialogs } = watch(page);
  const seen = await serveRefs(page, {
    refs: [{ ref: `${ALPHA}#2`, line: "step two of the Alpha run" }],
  });
  await connect(page);
  const text = `@run:${ALPHA}#2 what changed`;
  await draftOf(page).fill(text);
  await draftOf(page).press("Enter");
  const log = page.getByRole("log", { name: "Timeline" });
  await expect(log).toContainText("step two of the Alpha run", { timeout: 15_000 });
  await expect(log.getByText("@run:11111111#2", { exact: true })).toBeVisible();
  await expect(log.getByRole("list", { name: "Evidence refs" })).toBeVisible();
  expect(seen.messages).toEqual([text]);
  expect(problems).toEqual([]);
  expect(dialogs).toEqual([]);
});

test("a 422 bad_ref keeps the draft and shows the fixed text", async ({ page }) => {
  await serveRefs(page, { status: 422 });
  await connect(page);
  const text = `@run:${ALPHA} hello`;
  await draftOf(page).fill(text);
  await draftOf(page).press("Enter");
  await expect(page.getByText(BAD_REF)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("server text")).toHaveCount(0);
  await expect(draftOf(page)).toHaveValue(text);
  await expect(page.getByRole("log", { name: "Timeline" })).not.toContainText("hello");
});

test("no token reaches the URL, local storage or session storage", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await openList(page);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const stored = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
  );
  // A boolean, so a failure does not print the token.
  expect(stored.includes(token)).toBe(false);
  expect(page.url().includes(token)).toBe(false);
});

test("the list works in the shown tab only", async ({ page }) => {
  await serveRefs(page);
  await connect(page);
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await draftOf(page).click();
  await openList(page);
  await page.getByRole("tab").first().click();
  await expect(listOf(page)).toHaveCount(0);
  await expect(draftOf(page)).toHaveValue("");
});
