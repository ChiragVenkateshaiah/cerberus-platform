import { expect, test, type Page, type Route } from "@playwright/test";
import { connect, newSessionWithTurn } from "./helpers";

// ADR 0040 D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The real SPA is served by the
// real server, but every /api/inv/ call is answered here with hostile text in each shown field. The
// token is fake: the answers do not check it. Nothing may become markup, run, navigate or open a dialog.

const SESSION = "0".repeat(32);
// The model id and the eval_status are server text too: hostile here, shown only as text (ADR 0040 D6).
const HOSTILE_MODEL = "fake-" + "\u001b[31mid\u001b[0m <b>x</b>";
const HOSTILE_EVAL = "not-a-model <img src=x onerror=\"window.__pwned=1\">";
const ESC = "\u001b";
const BEL = "\u0007";
const RLO = "\u202e";
const PDF = "\u202c";
// Each marker is one kind of hostile text: ANSI colour, OSC 52 clipboard, bidi override, markup.
const HOSTILE = [
  `${ESC}[31mred${ESC}[0m`,
  `${ESC}]52;c;cHduZWQ=${BEL}`,
  `${RLO}evil${PDF}`,
  `<img src=x onerror="window.__pwned=1">`,
  `<script>window.__pwned=1</script>`,
  `<a href="x">link</a>`,
  `<iframe src="x"></iframe>`,
].join(" ");
// Clean turns each marker into plain ASCII, one "?" per character that is not printable ASCII.
const SHOWN_ANSI = "?[31mred?[0m";
const SHOWN_OSC = "?]52;c;cHduZWQ=?";
const SHOWN_BIDI = "?evil?";
const SHOWN_MARKUP = `<img src=x onerror="window.__pwned=1">`;
// Source: a session event is at most 64 KB per line (MAX_BYTES in console/client-core/src/sse.ts).
const TOOL_TEXT = HOSTILE + "y".repeat(50 * 1024);
const LONG_LABEL = HOSTILE + "x".repeat(100 * 1024);

function frame(seq: number, type: string, body: Record<string, unknown>): string {
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, type, ...body })}\n\n`;
}

// Turn 1: a started turn, a tool call, a tool result and an answer. Turn 2: a failed turn.
function frames(turn: number): string {
  if (turn === 1) {
    return [
      frame(1, "turn_started", { turn, model: HOSTILE }),
      frame(2, "tool_call", { turn, call_id: "c1", name: HOSTILE, arguments: { id: HOSTILE } }),
      frame(3, "tool_result", { turn, call_id: "c1", name: HOSTILE, ok: true, text: TOOL_TEXT, truncated: false }),
      frame(4, "turn_done", { turn, text: HOSTILE, model_calls: 1 }),
    ].join("");
  }
  return [
    frame(5, "turn_started", { turn, model: "fake" }),
    frame(6, "turn_failed", { turn, reason: "internal", text: HOSTILE }),
  ].join("");
}

async function answer(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

// The hostile answers. Each route answers the call the client makes; the turn number counts turns.
async function serveHostile(page: Page): Promise<void> {
  let turn = 0;
  await page.route(/\/api\/inv\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/inv/models") {
      return answer(route, 200, {
        ok: true,
        models: [{ id: HOSTILE_MODEL, label: LONG_LABEL, eval_status: HOSTILE_EVAL }],
      });
    }
    if (request.method() === "POST" && path === "/api/inv/sessions") {
      return answer(route, 201, { ok: true, session_id: SESSION, model: HOSTILE_MODEL });
    }
    if (request.method() === "POST" && path.endsWith("/turns")) {
      turn += 1;
      return answer(route, 202, { ok: true, turn });
    }
    if (request.method() === "GET" && path.endsWith("/events")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: frames(turn) });
    }
    return answer(route, 404, { ok: false, error: "not_found", text: "not found" });
  });
}

test("hostile text in every shown field stays text, and the page stays usable", async ({ page }) => {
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
  let navigations = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
    });
  });
  await serveHostile(page);
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  const input = page.getByLabel("Access token");
  await input.fill("0".repeat(64));
  await input.press("Enter");

  const draft = page.getByLabel("Message", { exact: true });
  await expect(draft).toBeFocused();
  await draft.pressSequentially("hi");
  await draft.press("Enter");
  const log = page.getByRole("log", { name: "Timeline" });
  await expect(log).toContainText(SHOWN_ANSI);
  await expect(log).toContainText("seen in");

  await draft.pressSequentially("again");
  await draft.press("Enter");
  await expect(page.getByText(/^error: \?\[31mred/)).toBeVisible();

  // No markup was made from the text: no injected image, frame, link, script or handler.
  const dom = await page.evaluate(() => ({
    injected: document.querySelectorAll("img, iframe, a, object, embed, form").length,
    inlineScripts: [...document.querySelectorAll("script")].filter((s) => s.textContent !== "").length,
    handlers: [...document.querySelectorAll("*")].filter((el) =>
      [...el.attributes].some((a) => a.name.startsWith("on")),
    ).length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
    text: document.body.textContent ?? "",
    csp: (window as unknown as { __csp: string[] }).__csp,
  }));
  expect(dom.injected).toBe(0);
  expect(dom.inlineScripts).toBe(0);
  expect(dom.handlers).toBe(0);
  expect(dom.pwned).toBe(true);
  expect(dom.csp).toEqual([]);

  // The text is shown as cleaned text: the escape codes and the bidi mark are "?".
  expect(dom.text).toContain(SHOWN_ANSI);
  expect(dom.text).toContain(SHOWN_OSC);
  expect(dom.text).toContain(SHOWN_BIDI);
  expect(dom.text).toContain(SHOWN_MARKUP);
  expect(dom.text).not.toContain(ESC);
  expect(dom.text).not.toContain(RLO);
  // Bounded: the 100 KB label and the 50 KB result are cut, so the page text stays small.
  expect(dom.text.length).toBeLessThan(60_000);

  // The eval_status is not "not-a-model", so no fake-model banner is made from the hostile value.
  expect(await page.getByRole("note").count()).toBe(0);

  // No navigation and no dialog. The page still takes input.
  expect(navigations).toBe(1);
  expect(dialogs).toEqual([]);
  await draft.fill("still here");
  await expect(draft).toHaveValue("still here");
  expect(problems).toEqual([]);
});

// A 4xx or 5xx answer with hostile text: the screen shows the fixed text of its error code only.
const REFUSAL_MARK = "REFUSED-MARK";

test("a refused request shows the fixed text, never the server text", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route(/\/api\/inv\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "GET" && path === "/api/inv/models") {
      return answer(route, 200, { ok: true, models: [{ id: "fake", label: "Fake", eval_status: "passed" }] });
    }
    return answer(route, 503, { ok: false, error: "unavailable", text: `${REFUSAL_MARK} ${HOSTILE}` });
  });
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  const input = page.getByLabel("Access token");
  await input.fill("0".repeat(64));
  await input.press("Enter");

  const draft = page.getByLabel("Message", { exact: true });
  await expect(draft).toBeFocused();
  await draft.pressSequentially("hi");
  await draft.press("Enter");
  await expect(page.getByText("error: The server is not available right now.")).toBeVisible();

  const text = await page.evaluate(() => document.body.textContent ?? "");
  expect(text).not.toContain(REFUSAL_MARK);
  expect(text).not.toContain(ESC);
  expect(text).not.toContain(RLO);
  expect(dialogs).toEqual([]);
  expect(pageErrors).toEqual([]);
});

// Hostile session titles in the Sessions dialog (card 21.20a). The server cuts titles to 60 characters, so the
// longest valid title is 60. An over-limit title is refused by the client schema: a unit test covers that.
test("hostile session titles show as text, and the filter keeps them", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await connect(page);
  const titles = [
    `${ESC}[31mred`,
    "nul\u0000byte",
    "zero\u200bwidth\u200d",
    "\u05d0\u05d1\u05d2 rtl",
    "",
    `<script>window.__pwned=1</script>`,
    `<img src=x onerror="window.__pwned=1">`,
    `${RLO}evil`,
    "q".repeat(60),
  ];
  await page.route(/\/api\/inv\/sessions(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const sessions = titles.map((title, i) => ({
      session_id: String(i).padStart(32, "0"),
      model: "fake-model",
      created: 100 - i,
      turns: 1,
      busy: false,
      title,
      preview: "",
    }));
    return answer(route, 200, { ok: true, sessions });
  });
  await page.getByRole("button", { name: "Sessions", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Sessions" });
  await expect(list).toBeVisible({ timeout: 10_000 });
  await expect(list.getByRole("option")).toHaveCount(titles.length);
  await expect(list.getByText("(no message yet)")).toBeVisible();
  expect(await list.locator("option img, option script, [role=option] img, [role=option] script").count()).toBe(0);
  const text = await list.textContent();
  expect(text ?? "").toContain("?[31mred");
  expect(text ?? "").not.toContain(ESC);
  expect(text ?? "").not.toContain(RLO);
  // The filter finds a hostile title by its visible characters, and no hidden character matches.
  await list.getByRole("textbox", { name: "Filter sessions" }).fill("zerowidth");
  await expect(list.getByRole("option")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(dialogs).toEqual([]);
  expect(pageErrors).toEqual([]);
});

// Card 21.20b. The palette filter and a typed argument are user text: they stay text, are cut, and make no markup.
test("the palette filter and a typed /model argument stay text, bounded, and make no markup", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await connect(page);
  const hostile = `${ESC}[31mmodel ${RLO}ledom <img src=x onerror="window.__pwned=1"> ${"x".repeat(10_000)}`;
  await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
  const filter = page.getByLabel("Filter commands");
  await filter.fill(hostile);
  // The filter is cut to 32 characters, and the control characters are not matched.
  expect((await filter.inputValue()).length).toBeLessThanOrEqual(32);
  await expect(page.getByText("No command matches the filter.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const draft = page.getByLabel("Message");
  await draft.fill(`/model <img src=x onerror="window.__pwned=1">`);
  await draft.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText("No such model.");
  const dom = await page.evaluate(() => ({
    injected: document.querySelectorAll("img").length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
    text: document.body.textContent ?? "",
  }));
  expect(dom.injected).toBe(0);
  expect(dom.pwned).toBe(true);
  expect(dom.text).not.toContain("<img");
  expect(dom.text).not.toContain(ESC);
  expect(dom.text).not.toContain(RLO);
  expect(dialogs).toEqual([]);
  expect(pageErrors).toEqual([]);
});

// Card 21.20p: a template argument is server-free text the user typed. A hostile one gives the fixed notice, shows no
// escape or bidi text, and sends nothing.
test("a hostile template argument stays text, bounded, and sends no turn", async ({ page }) => {
  let turns = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/turns")) turns += 1;
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill(`/why-failed ${ESC}${RLO}<img/src=x/onerror="window.__pwned=1">${"x".repeat(10_000)}`);
  await draft.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText("must be one complete reference");
  const dom = await page.evaluate(() => ({
    injected: document.querySelectorAll("img").length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
    text: document.body.textContent ?? "",
  }));
  expect(dom.injected).toBe(0);
  expect(dom.pwned).toBe(true);
  expect(dom.text).not.toContain("<img");
  expect(dom.text).not.toContain(ESC);
  expect(dom.text).not.toContain(RLO);
  expect(turns).toBe(0);
  expect(pageErrors).toEqual([]);
});

// The run view (card 21.20n): a step name is server text. It shows as text, at most 40 characters, and no markup runs.
test("hostile step names in the run view stay text, at most 40 characters, with no markup", async ({ page }) => {
  await connect(page);
  await newSessionWithTurn(page, "hostile run");
  const step = (over: Record<string, unknown>) => ({
    kind: "tool_call",
    turn: 1,
    name: "",
    status: "failed",
    stop_reason: "internal",
    tokens_in: 1,
    tokens_out: 0,
    timed: true,
    duration_ms: 7,
    ...over,
  });
  const steps = [
    step({ name: `${ESC}[2J<img src=x onerror=1>${RLO}` }),
    // The server cuts a name to 40 characters (RunStep maxLength); the client refuses a longer one.
    step({ name: "x".repeat(40), status: "ok", stop_reason: "none", timed: false, duration_ms: 0 }),
  ];
  await page.route(/\/api\/inv\/sessions\/[0-9a-f]{32}\/run$/, (route) =>
    answer(route, 200, { ok: true, session_id: SESSION, model: "fake-model", created: 1, busy: false, turns: 1, total: 2, truncated: false, cost: "none", steps }),
  );
  const draft = page.getByLabel("Message", { exact: true });
  await draft.focus();
  await draft.pressSequentially("/run");
  await draft.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Run" });
  await expect(dialog).toBeVisible();
  const first = await dialog.getByRole("listbox").getByRole("option").first().innerText();
  expect(first).toContain("<img src=x onerror=1>");
  expect(first).not.toContain(ESC);
  expect(first).not.toContain(RLO);
  expect(first).toContain("7 ms");
  await expect(dialog.locator("img")).toHaveCount(0);
  const last = await dialog.getByRole("listbox").getByRole("option").last().innerText();
  expect(last).toContain("x".repeat(40));
  expect(last).toContain("no timing");
});

// The compare view (card 21.20j): a step name of either run is server text. It shows as text, and no markup runs.
test("hostile step names in the compare view stay text, with no markup", async ({ page }) => {
  await connect(page);
  const LEFT_ID = SESSION;
  const RIGHT_ID = "1".repeat(32);
  const step = (over: Record<string, unknown>) => ({
    kind: "tool_call",
    turn: 1,
    name: "",
    status: "failed",
    stop_reason: "internal",
    tokens_in: 1,
    tokens_out: 0,
    timed: true,
    duration_ms: 7,
    ...over,
  });
  const leftSteps = [step({ name: `${ESC}[2J<img src=x onerror=1>${RLO}` })];
  const rightSteps = [step({ name: "plain", status: "ok", stop_reason: "none", timed: false, duration_ms: 0 })];
  await page.route(/\/api\/inv\/sessions\/[0-9a-f]{32}\/run$/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[4] ?? "";
    const steps = id === RIGHT_ID ? rightSteps : leftSteps;
    return answer(route, 200, { ok: true, session_id: id, model: "fake-model", created: 1, busy: false, turns: 1, total: steps.length, truncated: false, cost: "none", steps });
  });
  const draft = page.getByLabel("Message", { exact: true });
  await draft.focus();
  await draft.pressSequentially(`/compare ${LEFT_ID} ${RIGHT_ID}`);
  await draft.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Compare" });
  await expect(dialog).toBeVisible();
  const first = await dialog.getByRole("listbox").getByRole("option").first().innerText();
  expect(first).toContain("<img src=x onerror=1>");
  expect(first).not.toContain(ESC);
  expect(first).not.toContain(RLO);
  await expect(dialog.locator("img")).toHaveCount(0);
});

// Card 21.20k. A tab label is the first message of its tab, so a hostile message shows in the tab bar as text.
test("a hostile first message stays text in the tab label, and makes no markup", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await serveHostile(page);
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  const input = page.getByLabel("Access token");
  await input.fill("0".repeat(64));
  await input.press("Enter");

  const draft = page.getByLabel("Message", { exact: true });
  await expect(draft).toBeFocused();
  await draft.pressSequentially(`<img src=x onerror="window.__pwned=1">`);
  await draft.press("Enter");
  // The label is cut to 16 characters, so the first part of the message is the label.
  await expect(page.getByRole("tab", { name: /<img src=x onerr/ })).toHaveCount(1);
  const dom = await page.evaluate(() => ({
    images: document.querySelectorAll("img").length,
    inTabs: document.querySelectorAll('[role="tablist"] img, [role="tablist"] script').length,
    pwned: (window as unknown as { __pwned?: number }).__pwned === undefined,
  }));
  expect(dom).toEqual({ images: 0, inTabs: 0, pwned: true });
  expect(dialogs).toEqual([]);
});

// Card 21.20f. The `@` list shows hostile session titles as text, and a hostile ref line shows as text in the timeline.
test("hostile titles in the @ list and a hostile ref line stay text, with no markup", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  const titles = [`${ESC}[31mred`, `<img src=x onerror="window.__pwned=1">`, `${RLO}evil`, "q".repeat(60)];
  await page.route(/\/api\/inv\/sessions(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const sessions = titles.map((title, i) => ({
      session_id: String(i + 1).repeat(32),
      model: "fake-model",
      created: 100 - i,
      turns: 1,
      busy: false,
      title,
      preview: "",
    }));
    return answer(route, 200, { ok: true, sessions });
  });
  // The turn reply carries a ref whose line is hostile. The event stream ends the turn at once.
  await page.route(/\/api\/inv\/sessions\/[^/]+\/turns$/, async (route) =>
    answer(route, 202, { ok: true, turn: 1, refs: [{ ref: `${"0".repeat(32)}#1`, line: HOSTILE }] }),
  );
  await page.route(/\/api\/inv\/sessions\/[^/]+\/events$/, async (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: frame(1, "turn_done", { turn: 1, text: "ok", model_calls: 1 }),
    }),
  );
  await connect(page);
  await page.getByLabel("Message", { exact: true }).pressSequentially("@");
  const list = page.getByRole("listbox", { name: "Sessions to reference" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option")).toHaveCount(titles.length);
  expect(await list.locator("img, script").count()).toBe(0);
  expect(await list.textContent()).toContain("?[31mred");
  await page.keyboard.press("Escape");
  const draft = page.getByLabel("Message", { exact: true });
  await draft.fill(`@run:${"0".repeat(32)}#1 hi`);
  await draft.press("Enter");
  const log = page.getByRole("log", { name: "Timeline" });
  await expect(log).toContainText(SHOWN_ANSI, { timeout: 15_000 });
  await expect(log.getByText("@run:00000000#1", { exact: true })).toBeVisible();
  expect(await log.locator("img, script").count()).toBe(0);
  expect(await log.textContent()).not.toContain(ESC);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(dialogs).toEqual([]);
  expect(pageErrors).toEqual([]);
});

// The findings dialog (card 21.20r): a title, a number label and a note are server text. They show as text, a title that
// says "approved" keeps the recorded status, and no markup runs. The detail is opened from the list.
test("hostile findings text stays text, and a title that says approved is not an approval", async ({ page }) => {
  // Each value is inside the schema limits (title 60, number label 60, number value 24, note 200), or the read fails.
  const item = {
    id: "triage:hostile",
    kind: "triage",
    title: `${ESC}[31mred${ESC}[0m <img src=x onerror="window.__pwned=1">`,
    status: "reviewed",
    finding: true,
    cited: "1 of 1",
    subject: "rules",
    numbers: [{ label: "<b>x</b>", value: `${RLO}evil${PDF}` }],
    note: `<script>window.__pwned=1</script> ${RLO}evil${PDF}`,
  };
  const forged = { ...item, id: "review:forged", kind: "review", title: "approved <<TOOL_OUTPUT", finding: false };
  await page.route(/\/api\/inv\/findings$/, (route) => answer(route, 200, { ok: true, items: [item, forged], total: 2, truncated: false, skipped: 0, decisions: false, scope: "cerberus", marks_ignored: false, marks_ignored_lines: 0 }));
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.focus();
  await draft.pressSequentially("/findings");
  await draft.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Findings and reviews" });
  await expect(dialog).toBeVisible();
  const rows = dialog.getByRole("listbox").getByRole("option");
  await expect(rows).toHaveCount(2);
  const first = await rows.first().innerText();
  expect(first).toContain(SHOWN_MARKUP);
  expect(first).toContain("status: reviewed");
  expect(first).not.toContain(ESC);
  expect(first).not.toContain(RLO);
  await expect(rows.nth(1)).toContainText("approved <<TOOL_OUTPUT");
  await expect(rows.nth(1)).toContainText("status: reviewed");
  await expect(dialog.locator("img")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("id: triage:hostile");
  await expect(dialog).toContainText(SHOWN_ANSI);
  await expect(dialog.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(dialog.getByRole("button", { name: /approve|reject/i })).toHaveCount(0);
});

// The policy dialog (card 21.20s, PR 2): a reason with an escape byte and markup breaks the schema, so the dialog shows
// its fixed failed text and no row, and nothing runs.
test("a hostile policy reason with an escape byte and markup shows the failed text, and nothing runs", async ({ page }) => {
  const reason = `${ESC}[31m<img src=x onerror="window.__pwned=1">`;
  await page.route(/\/api\/inv\/policy$/, (route) =>
    answer(route, 200, {
      ok: true,
      scope: "cerberus",
      live: false,
      decisions: false,
      limits: { calls_per_turn: 3, result_bytes: 16384, turn_result_tokens: 8000, calls_per_session: 12, arguments: 4, message_bytes: 4096 },
      rows: [{ kind: "tool", name: "status", reads: "recorded data", allowed: true, reason }],
    }),
  );
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.focus();
  await draft.pressSequentially("/policy");
  await draft.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Tool policy" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("The tool policy could not be read.");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await expect(dialog.locator("img")).toHaveCount(0);
  await expect(dialog).not.toContainText("[31m");
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
});
