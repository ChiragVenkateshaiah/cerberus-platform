// Tester lane T4 (hunt): the real command dispatcher, the leader key and the live-read confirm, with hostile arguments (C2, C4, C6).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMAND_SPECS, createConsoleStore, createTabSet, LEADER_KEYS, NetworkError, type Api } from "console-client-core";
import { App } from "./app";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-commands-"));
  mkdirSync(join(root, "exports"), { mode: 0o700 });
  mkdirSync(join(root, "drafts"), { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const SID = "0123456789abcdef0123456789abcdef";
function make() {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec = (name: string) => async (...args: unknown[]) => {
    calls.push({ name, args });
    throw new NetworkError();
  };
  const api = {
    listModels: async () => (calls.push({ name: "listModels", args: [] }), { ok: true, models: [] }),
    listSessions: async (...args: unknown[]) => (calls.push({ name: "listSessions", args }), { ok: true, sessions: [] }),
    getHistory: rec("getHistory"),
    getRun: rec("getRun"),
    getFindings: rec("getFindings"),
    getPolicy: rec("getPolicy"),
    aws: rec("aws"),
    createSession: rec("createSession"),
    createTurn: rec("createTurn"),
    cancelTurn: rec("cancelTurn"),
    deleteSession: rec("deleteSession"),
    createDecision: rec("createDecision"),
    streamEvents: rec("streamEvents"),
  } as unknown as Api;
  const sent: string[] = [];
  const mk = () => ({ running: false, async send(t: string, a?: () => void) { sent.push(t); a?.(); }, async cancel() {}, setModel() {} });
  const tabs = createTabSet({ makeTab: () => ({ store: createConsoleStore(), session: mk() as never }) as never });
  return { api, calls, sent, tabs };
}

async function mount(opts: { onQuit?: () => void } = {}) {
  const h = make();
  const setup = await testRender(
    () => <App tabs={h.tabs} session={h.tabs.active().session} store={h.tabs.active().store} api={h.api} onQuit={opts.onQuit ?? (() => {})} importDir={join(root, "exports")} draftDir={join(root, "drafts")} />,
    { width: 120, height: 40, exitOnCtrlC: false },
  );
  return { setup, ...h };
}

const ARGS = ["", " ", "x".repeat(5000), "\x00", "\x1b]52;c;QUJD\x07", "\u202e", "\ud800", "\u{1F600}", "../../etc/passwd", "$(id)", "`id`", "; rm -rf ~", "-h", "--help", "@run:" + "0".repeat(32), "0".repeat(32), SID + " " + SID, SID + " " + SID + " " + SID, "99999999999999999999", "-1", "1e9", "new", "close", "NaN", "__proto__", "constructor"];

test("hunt C2/C6: every command with every hostile argument leaves the client alive, sends nothing, and calls only the allowed routes", async () => {
  let quits = 0;
  const { setup, calls, sent } = await mount({ onQuit: () => quits++ });
  const unhandled: unknown[] = [];
  const on = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", on);
  try {
    const allowed = new Set(["listModels", "listSessions", "getHistory", "getRun", "getFindings", "getPolicy", "aws"]);
    for (const spec of COMMAND_SPECS) {
      if (spec.name === "quit") continue;
      for (const arg of ARGS) {
        await setup.mockInput.typeText(`/${spec.name} ${arg}`.slice(0, 600));
        setup.mockInput.pressEnter();
        await Bun.sleep(3);
        // Close any panel or dialog, then clear the draft with Backspace (Ctrl+C on an empty draft quits).
        await setup.mockInput.pressKeys(["\x1b", "\x1b", ...Array<string>(40).fill("\x7f")]);
      }
    }
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("FAKE MODEL - synthetic text only");
    expect(sent).toEqual([]);
    expect(quits).toBe(0);
    expect(calls.length).toBeGreaterThan(20);
    for (const c of calls) expect(allowed.has(c.name)).toBe(true);
    // The live status read never carries a confirm: the dialog was never answered Yes.
    for (const c of calls.filter((x) => x.name === "aws")) expect(c.args[1]).not.toBe(true);
    // A route that takes a session id got a valid one only.
    for (const c of calls.filter((x) => x.name === "getRun" || x.name === "getHistory")) expect(String(c.args[0])).toMatch(/^[0-9a-f]{32}$/);
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", on);
    await setup.dispose();
  }
}, 60_000);

test("hunt C6: /status asks first; Enter on the default and Escape make no live read; only Yes does (ADR 0039 D4)", async () => {
  const { setup, calls } = await mount();
  try {
    await setup.mockInput.typeText("/status");
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Live read, costs cents. Run?");
    // The default is No.
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    expect(calls.filter((c) => c.name === "aws")).toEqual([]);
    // Escape, and Tab then Escape, make no read either.
    await setup.mockInput.typeText("/status");
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    await setup.mockInput.pressKeys(["\t", "\x1b"]);
    await Bun.sleep(30);
    expect(calls.filter((c) => c.name === "aws")).toEqual([]);
    // Hostile keys inside the dialog: still no read.
    await setup.mockInput.typeText("/status");
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    await setup.mockInput.pressKeys(["y", "Y", "\x1b[200~y\r\x1b[201~", "\x1b[A", "\x1b[B", "\x7f", "\x00"]);
    await Bun.sleep(30);
    expect(calls.filter((c) => c.name === "aws")).toEqual([]);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt C4: every leader letter and digit, armed by Ctrl+L, runs at most its action, never types, never sends", async () => {
  const { setup, sent, calls } = await mount();
  const letters = [..."abcdefghijklmnopqrstuvwxyz0123456789[]"];
  try {
    for (const ch of letters) {
      await setup.mockInput.pressKeys(["\x0c", ch]);
      await Bun.sleep(3);
      await setup.mockInput.pressKeys(["\x1b", "\x1b"]);
    }
    await setup.renderOnce();
    expect(sent).toEqual([]);
    // The letters that are not leader keys left no text in the draft: Enter sends nothing.
    setup.mockInput.pressEnter();
    await Bun.sleep(20);
    expect(sent).toEqual([]);
    expect(Object.values(LEADER_KEYS).length).toBe(16);
    for (const c of calls) expect(["listModels", "listSessions", "cancelTurn"]).toContain(c.name);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt C4: Ctrl+C clears a draft first and quits only on an empty draft", async () => {
  let quits = 0;
  const { setup } = await mount({ onQuit: () => quits++ });
  try {
    await setup.mockInput.typeText("something");
    await setup.mockInput.pressKeys(["\x03"]);
    expect(quits).toBe(0);
    await setup.mockInput.pressKeys(["\x03"]);
    expect(quits).toBe(1);
  } finally {
    await setup.dispose();
  }
});
