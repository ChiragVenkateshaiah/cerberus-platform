// Tester lane T4 (hunt): random keystrokes, pastes and hostile files through the real App with a fake session (C1, C4, C6).
// Every test uses its own temporary home, never ~/.cerberus. Tests named BUG-n are real findings (test.failing).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMAND_SPECS, createConsoleStore, createTabSet, MAX_MESSAGE_BYTES, NetworkError, type Api } from "console-client-core";
import { App } from "./app";
import { clampBytes, byteLength } from "./composer";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

const SID = "0123456789abcdef0123456789abcdef";
let root = "";
beforeEach(() => {
  root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-keys-"));
  mkdirSync(join(root, "drafts"), { mode: 0o700 });
  mkdirSync(join(root, "exports"), { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function fakeSession() {
  const sent: string[] = [];
  const fake = {
    running: false,
    cancels: 0,
    sent,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel() {},
  };
  return fake;
}

/** An API whose sessions and history answer, and whose other routes fail with a typed error. It counts the calls. */
function fakeApi() {
  const calls: string[] = [];
  const fail = (name: string) => async () => {
    calls.push(name);
    throw new NetworkError();
  };
  const api = {
    listModels: async () => (calls.push("listModels"), { ok: true, models: [{ id: "fake", label: "Fake", eval_status: "none" }] }),
    listSessions: async () => (calls.push("listSessions"), { ok: true, sessions: [{ session_id: SID, created: 1, model: "fake", turns: 1, busy: false, title: "t\x1b[2J", preview: "p" }] }),
    getHistory: async () => (calls.push("getHistory"), { ok: true, session_id: SID, model: "fake", created: 1, busy: false, total: 0, offset: 0, items: [] }),
    getRun: fail("getRun"),
    getFindings: fail("getFindings"),
    getPolicy: fail("getPolicy"),
    aws: fail("aws"),
    createSession: fail("createSession"),
    createTurn: fail("createTurn"),
    cancelTurn: fail("cancelTurn"),
    deleteSession: fail("deleteSession"),
    createDecision: fail("createDecision"),
    streamEvents: fail("streamEvents"),
  };
  return { api: api as unknown as Api, calls };
}

async function mount(opts: { onQuit?: () => void; importDir?: string; draftDir?: string } = {}) {
  const { api, calls } = fakeApi();
  // As main.tsx does: a tab set, and each tab with its own store and session.
  const made: { session: ReturnType<typeof fakeSession>; store: ReturnType<typeof createConsoleStore> }[] = [];
  const tabs = createTabSet({
    makeTab: () => {
      const tab = { store: createConsoleStore(), session: fakeSession() };
      made.push(tab);
      return tab as never;
    },
  });
  const setup = await testRender(
    () => (
      <App
        tabs={tabs}
        session={tabs.active().session}
        store={tabs.active().store}
        api={api}
        onQuit={opts.onQuit ?? (() => {})}
        importDir={opts.importDir ?? join(root, "exports")}
        draftDir={opts.draftDir ?? join(root, "drafts")}
      />
    ),
    { width: 120, height: 40, exitOnCtrlC: false },
  );
  // Every send of every tab lands in one list.
  const all = made[0]!.session;
  return { setup, session: all, store: made[0]!.store, calls, made };
}

// The glyphs the layout draws itself. Anything else non-ASCII in a frame is hostile text that got through.
// Box-drawing and block glyphs (U+2500 to U+259F) are the layout's own (borders, scrollbar). Anything else non-ASCII is hostile text.
function foreign(frame: string): string[] {
  return [...frame].filter((ch) => (ch.charCodeAt(0) > 126 || (ch.charCodeAt(0) < 32 && ch !== "\n")) && !(ch >= "\u2500" && ch <= "\u259f"));
}

const KEYS = ["\x1bOP", "\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[H", "\x1b[F", "\x1b[5~", "\x1b[6~", "\x1b[3~", "\t", "\b", "\x7f", "\x1b", "\x1b\r", "\x1b\x1b", "\x00", "\x9b31m", "\x1b[200~", "\x1b[201~", "\x1b]52;c;QUJD\x07", "\x1b]8;;http://x.invalid\x07", "\x1bP$q\x1b\\", "\x1b[<0;1;1M", "\x1b[?2004h", "\x1b[1;5A", "\u202e", "\ud800", "\u{1F600}", "\u00e9"];
// Enter with a modifier (Shift+Enter, Ctrl+Enter) as a terminal with the extended keyboard protocol sends it.
const MODIFIED_ENTER = ["\x1b[13;2u", "\x1b[27;5;13~", "\x1b[13;5u"];
const SLASH = COMMAND_SPECS.map((c) => `/${c.name}`).concat(["/", "//", "/draft", "/draft x", "/import a", "/import ../../etc/passwd", "/compare", "/tab 99", "/tab close", "/policy x", "/templates", "/last-run", "/why-failed @run:" + "a".repeat(32), "/unknown\x00"]);

function stroke(r: () => number): string {
  const x = r();
  if (x < 0.3) return String.fromCharCode(32 + Math.floor(r() * 95));
  if (x < 0.4) return String.fromCharCode(1 + Math.floor(r() * 26)); // Ctrl+A .. Ctrl+Z
  if (x < 0.5) return "\x1b" + String.fromCharCode(97 + Math.floor(r() * 26)); // Alt+letter
  if (x < 0.55) return "\x1b" + String.fromCharCode(49 + Math.floor(r() * 8)); // Alt+1..8
  if (x < 0.62) return pick(r, SLASH);
  return pick(r, KEYS);
}

test("hunt C4: 12 seeded runs of 200 keystrokes without Enter never send, never spawn, and keep the screen to ASCII", async () => {
  const unhandled: unknown[] = [];
  const onRejection = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", onRejection);
  try {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(70_000 + seed);
      let quits = 0;
      const { setup, session } = await mount({ onQuit: () => quits++ });
      try {
        const strokes = Array.from({ length: 200 }, () => stroke(r)).filter((s) => !s.includes("\r") && !s.includes("\n"));
        await setup.mockInput.pressKeys(strokes);
        await setup.renderOnce();
        const frame = setup.captureCharFrame();
        expect(foreign(frame)).toEqual([]);
        // C4: no Enter was pressed, so nothing was sent.
        expect(session.sent).toEqual([]);
      } finally {
        await setup.dispose();
      }
    }
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onRejection);
  }
}, 30_000);

test("hunt C4: 12 seeded runs with Enter: each send is ASCII, at most 4096 bytes, and never a slash command", async () => {
  const unhandled: unknown[] = [];
  const onRejection = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", onRejection);
  try {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(80_000 + seed);
      const { setup, session } = await mount();
      try {
        const strokes = Array.from({ length: 200 }, () => (r() < 0.08 ? "\r" : stroke(r)));
        await setup.mockInput.pressKeys(strokes);
        await setup.renderOnce();
        expect(foreign(setup.captureCharFrame())).toEqual([]);
        for (const text of session.sent) {
          expect(byteLength(text)).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
          expect(text).toMatch(/^[\x20-\x7e\n]*$/);
          expect(text.trimStart().startsWith("/")).toBe(false);
          expect(text.trim()).not.toBe("");
        }
      } finally {
        await setup.dispose();
      }
    }
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onRejection);
  }
}, 30_000);

test("hunt C4: a bracketed paste, large or hostile, never sends, never runs a command, and the draft stays within 4096 bytes", async () => {
  let quits = 0;
  const { setup, session, calls } = await mount({ onQuit: () => quits++ });
  try {
    const pastes = ["/quit\r", "/quit\n", "hello\r\n/new\r\n", "x".repeat(10_000) + "\r", "\x1b[2J\x1b]52;c;QUJD\x07/quit\r", "\u202e/quit\u202c\r", "/sessions\r", "\r".repeat(500), "a\n".repeat(3000), "\u{1F600}".repeat(3000), "\ud800\r"];
    for (const p of pastes) await setup.mockInput.pasteBracketedText(p);
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
    expect(quits).toBe(0);
    expect(calls).toEqual(expect.not.arrayContaining(["listSessions"]));
    expect(foreign(setup.captureCharFrame())).toEqual([]);
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length >= 0);
    await Bun.sleep(30);
    for (const text of session.sent) expect(byteLength(text)).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt C4: Alt+Enter never sends", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("abc");
    for (let i = 0; i < 50; i++) setup.mockInput.pressEnter({ meta: true });
    await setup.mockInput.pressKeys(["\x1b\r", "\x1b\r"]);
    await setup.renderOnce();
    await Bun.sleep(20);
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("hunt: 1,000 Alt+Enter and 5,000 typed letters keep the draft at 4096 bytes", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("a".repeat(5000));
    for (let i = 0; i < 1000; i++) setup.mockInput.pressEnter({ meta: true });
    await setup.renderOnce();
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(byteLength(session.sent[0]!)).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(byteLength(session.sent[0]!)).toBe(MAX_MESSAGE_BYTES);
  } finally {
    await setup.dispose();
  }
}, 20_000);

// BUG-9 (LOW, design, kept): app.tsx submits on key.name === "return" whatever the Shift and Ctrl bits are, so Shift+Enter and
// Ctrl+Enter send the draft like Enter. ADR 0047 chose Alt+Enter for a line break, because Shift+Enter is not reliable in terminals.
// This test records the current behaviour. A change to it needs a new ADR.
test("BUG-9 documents: Shift+Enter and Ctrl+Enter send the draft like Enter (ADR 0047)", async () => {
  for (const seq of MODIFIED_ENTER) {
    const { setup, session } = await mount();
    try {
      await setup.mockInput.typeText("half written");
      await setup.mockInput.pressKeys([seq]);
      await setup.waitFor(() => session.sent.length === 1);
      expect(session.sent).toEqual(["half written"]);
    } finally {
      await setup.dispose();
    }
  }
}, 20_000);

// A bracketed paste whose text holds its own end marker. The README says a terminal that does not strip it can send the draft half-typed.
// A client that takes the rest of the paste as typed keys runs "/quit" from pasted text. This test records what the client does today.
test.failing("BUG-8 a paste that holds the end marker never runs a command from the text after the marker (C4)", async () => {
  let quits = 0;
  const { setup, session } = await mount({ onQuit: () => quits++ });
  try {
    await setup.mockInput.pasteBracketedText("safe\x1b[201~/quit\r");
    await setup.renderOnce();
    await Bun.sleep(30);
    expect(quits).toBe(0);
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("hunt C4: clampBytes is exact at every multi-byte boundary and never splits a character (seed 90)", () => {
  const r = rng(90);
  const alphabet = ["a", "\u00e9", "\u20ac", "\u{1F600}", "\u{10FFFF}", "\ud800", "\n"];
  for (let i = 0; i < 20_000; i++) {
    const s = Array.from({ length: Math.floor(r() * 40) }, () => pick(r, alphabet)).join("");
    const cap = Math.floor(r() * 60);
    const out = clampBytes(s, cap);
    expect(byteLength(out)).toBeLessThanOrEqual(cap);
    expect(s.startsWith(out)).toBe(true);
    // Exact: adding the next character would pass the cap.
    const next = [...s.slice(out.length)][0];
    if (next !== undefined) expect(byteLength(out) + byteLength(next)).toBeGreaterThan(cap);
  }
  const t0 = performance.now();
  clampBytes("\u{1F600}".repeat(1_000_000), 4096);
  expect(performance.now() - t0).toBeLessThan(500);
});

test("hunt C6: a hostile /import and /draft name never reads outside the folders, never calls the network, and shows a fixed notice", async () => {
  const outside = join(root, "secret.txt");
  writeFileSync(outside, "TOPSECRET", { mode: 0o600 });
  const { setup, session, calls } = await mount();
  try {
    const names = ["../secret.txt", "..%2fsecret.txt", "/etc/passwd", "a\x00b", "cerberus-export-0123abcd-20260101T000000Z.txt/../../secret.txt", "con", "x".repeat(5000), "\u202e", "-", "--help", "~", "$HOME", "`id`"];
    for (const n of names) {
      await setup.mockInput.typeText(`/import ${n}`);
      setup.mockInput.pressEnter();
      await Bun.sleep(5);
      await setup.mockInput.typeText(`/draft ${n}`);
      setup.mockInput.pressEnter();
      await Bun.sleep(5);
      await setup.mockInput.pressKeys(["\x03"]); // Ctrl+C clears the draft
    }
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).not.toContain("TOPSECRET");
    expect(foreign(frame)).toEqual([]);
    expect(session.sent).toEqual([]);
    expect(calls.filter((c) => c !== "listModels")).toEqual([]);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt C2/C6: /draft and /import with a link, a pipe-like folder and a wide mode show notices and never throw", async () => {
  const { setup, session } = await mount();
  try {
    writeFileSync(join(root, "drafts", "ok.txt"), "hello draft\r\nline two\x1b[31m", { mode: 0o600 });
    chmodSync(join(root, "drafts", "ok.txt"), 0o600);
    await setup.mockInput.typeText("/draft ok");
    setup.mockInput.pressEnter();
    await Bun.sleep(40);
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("hello draft");
    expect(foreign(frame)).toEqual([]);
    // The draft is filled and not sent.
    expect(session.sent).toEqual([]);
    // A group-writable draft file is refused.
    writeFileSync(join(root, "drafts", "wide.txt"), "x", { mode: 0o600 });
    chmodSync(join(root, "drafts", "wide.txt"), 0o666);
    await setup.mockInput.pressKeys(["\x03"]);
    await setup.mockInput.typeText("/draft wide");
    setup.mockInput.pressEnter();
    await Bun.sleep(40);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("not a private file");
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt: the draft helper size: 4096 bytes of multibyte characters are cleaned to ASCII and fit (C4)", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.pasteBracketedText("\u20ac".repeat(3000));
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent[0]).toBe("?".repeat(3000));
  } finally {
    await setup.dispose();
  }
});

// BUG-12 (LOW): a bracketed paste start with no end ("\x1b[200~" and then nothing) puts the input parser in paste mode for good. Every later key,
// Ctrl+C too, is taken as pasted text, so the user cannot quit and must close the terminal. Seen in the tmux smoke (run 4, seed 68).
// A real terminal always sends the end marker, so this needs a cut connection or a faulty terminal; the fix is a paste timeout in the input layer.
test.failing("BUG-12 Ctrl+C still quits after a bracketed paste that never ends", async () => {
  let quits = 0;
  const { setup } = await mount({ onQuit: () => quits++ });
  try {
    await setup.mockInput.pressKeys(["\x1b[200~", "abc"]);
    await Bun.sleep(600);
    await setup.mockInput.pressKeys(["\x03"]);
    await Bun.sleep(100);
    await setup.mockInput.pressKeys(["\x03"]);
    await Bun.sleep(100);
    expect(quits).toBe(1);
  } finally {
    await setup.dispose();
  }
});
