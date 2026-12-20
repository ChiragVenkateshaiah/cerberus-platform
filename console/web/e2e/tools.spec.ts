import { expect, test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { blockingViolations, connect, turn } from "./helpers";

// ADR 0040 D2, D6; card 21.20d. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The tool
// blocks against the real server with the fake model, and against mocked answers with hostile text. The fixture is
// src/test/hostile.json, generated from console/tests/hostile.py. The run time is the time this client saw.

const FIXTURE: string[] = JSON.parse(readFileSync(new URL("../src/test/hostile.json", import.meta.url), "utf8"));
// The last two fixture strings carry ESC, bidi, zero-width and an <img onerror> each (card 21.20d).
const HOSTILE_NAME = FIXTURE[FIXTURE.length - 2];
const HOSTILE_KEY = FIXTURE[FIXTURE.length - 1];
const SESSION = "0".repeat(32);
// Source: a session event is at most 64 KB per line (MAX_BYTES in console/client-core/src/sse.ts), so a longer
// field is dropped as malformed before the timeline. The fields here are 60 KB each, in one event each.
const BIG = "y".repeat(60 * 1024);

const log = (page: Page) => page.getByRole("log", { name: "Timeline" });
const headers = (page: Page) => log(page).getByRole("button", { name: /^Tool / });

async function answer(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function frame(seq: number, type: string, body: Record<string, unknown>): string {
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, type, turn: 1, ...body })}\n\n`;
}

// One turn: an ok call with hostile name, key, value and result, then a failed call.
const TURN_FRAMES = [
  frame(1, "turn_started", { model: "fake" }),
  frame(2, "tool_call", { call_id: "c1", name: HOSTILE_NAME, arguments: { [HOSTILE_KEY]: HOSTILE_NAME + BIG } }),
  frame(3, "tool_result", { call_id: "c1", name: HOSTILE_NAME, ok: true, text: HOSTILE_KEY + BIG, truncated: false }),
  frame(4, "tool_call", { call_id: "c2", name: "cost", arguments: {} }),
  frame(5, "tool_result", { call_id: "c2", name: "cost", ok: false, text: "fail text", truncated: false }),
  frame(6, "turn_done", { text: "hostile answer done", model_calls: 2 }),
].join("");

// Every /api/inv/ call is answered here. The token is fake: the answers do not check it.
async function serveTurn(page: Page): Promise<void> {
  await page.route(/\/api\/inv\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/inv/models") {
      return answer(route, 200, { ok: true, models: [{ id: "fake", label: "Fake model", eval_status: "not-a-model" }] });
    }
    if (request.method() === "POST" && path === "/api/inv/sessions") {
      return answer(route, 201, { ok: true, session_id: SESSION, model: "fake" });
    }
    if (request.method() === "POST" && path.endsWith("/turns")) {
      return answer(route, 202, { ok: true, turn: 1 });
    }
    if (request.method() === "GET" && path.endsWith("/events")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: TURN_FRAMES });
    }
    return answer(route, 404, { ok: false, error: "not_found", text: "not found" });
  });
}

test("a tool block opens and folds with Enter and Space, and the focus stays on it", async ({ page }) => {
  await connect(page);
  await turn(page, "tools please");
  await expect(headers(page)).toHaveCount(2);
  const first = headers(page).first();
  const start = (await first.getAttribute("aria-expanded")) ?? "false";
  const flipped = start === "true" ? "false" : "true";
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", flipped);
  await expect(first).toBeFocused();
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-expanded", start);
  await expect(first).toBeFocused();
});

test("Tab moves from the timeline to the first tool block, then to the next one", async ({ page }) => {
  await connect(page);
  await turn(page, "tab order");
  await log(page).focus();
  await page.keyboard.press("Tab");
  await expect(headers(page).nth(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(headers(page).nth(1)).toBeFocused();
});

test("/tools opens every tool block, and a second /tools folds them all", async ({ page }) => {
  await connect(page);
  await turn(page, "tools command");
  const draft = page.getByLabel("Message", { exact: true });
  await draft.pressSequentially("/tools");
  await draft.press("Enter");
  for (const i of [0, 1]) await expect(headers(page).nth(i)).toHaveAttribute("aria-expanded", "true");
  await draft.pressSequentially("/tools");
  await draft.press("Enter");
  for (const i of [0, 1]) await expect(headers(page).nth(i)).toHaveAttribute("aria-expanded", "false");
});

test("hostile tool text stays text, a failed block opens, an ok block folds, and the header stays bounded", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  await serveTurn(page);
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.pressSequentially("hostile");
  await draft.press("Enter");
  await expect(log(page)).toContainText("hostile answer done");

  const ok = headers(page).nth(0);
  const failed = headers(page).nth(1);
  await expect(ok).toHaveAttribute("aria-expanded", "false");
  await expect(failed).toHaveAttribute("aria-expanded", "true");
  // The header is one line of bounded text: the name is cut to 40 characters, the time is a fixed text.
  expect((await ok.textContent()) ?? "").toMatch(/ok seen in \d+ ms$/);
  expect(((await ok.textContent()) ?? "").length).toBeLessThan(160);

  const dom = await page.evaluate(() => ({
    injected: document.querySelectorAll("img, iframe, a, object, embed, form").length,
    inlineScripts: [...document.querySelectorAll("script")].filter((s) => s.textContent !== "").length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
  }));
  expect(dom.injected).toBe(0);
  expect(dom.inlineScripts).toBe(0);
  expect(dom.pwned).toBe(true);

  // The failed block shows its result as text. Its body is bounded: 16 KB of arguments and 16 KB of result, at most.
  const failedBody = page.locator(`[id="${await failed.getAttribute("aria-controls")}"]`);
  await expect(failedBody).toContainText("failed: fail text");
  // The open ok block, by keyboard: Enter, and then its body is bounded text with no escape byte.
  await ok.focus();
  await page.keyboard.press("Enter");
  await expect(ok).toHaveAttribute("aria-expanded", "true");
  const okBody = await page.locator(`[id="${await ok.getAttribute("aria-controls")}"]`).textContent();
  expect(okBody?.length ?? 0).toBeLessThan(40_000);
  expect(okBody).not.toContain("\u001b");
  expect(okBody).not.toContain("‮");
  // SafeText shows the cleaned text: each escape byte becomes "?". This check depends on that replacement character.
  expect(okBody).toContain("?[31mtool?[0m");

  expect(dialogs).toEqual([]);
  expect(problems).toEqual([]);
  expect(await blockingViolations(page)).toEqual([]);
});
