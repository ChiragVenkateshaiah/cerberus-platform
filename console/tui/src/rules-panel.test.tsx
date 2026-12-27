// The house rules panel (ADR 0046 D7, S3): the title, the header and the lines, the session label with the read asked
// about that session, the off message for a 404, a failed read with no server text, the keys with both ends, Escape
// and the focus, hostile text shown as text, and no read but the one GET. The keys go through the real App and a fake
// API. The hostile case also uses the real client (createApi).
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  ApiError,
  createApi,
  createConsoleStore,
  createTabSet,
  RULES_FAILED_TEXT,
  RULES_HEADER,
  RULES_LOADING_TEXT,
  RULES_OFF_TEXT,
  RULES_TITLE,
  type Api,
  type RulesView,
} from "console-client-core";
import { App } from "./app";
import { RULES_ARGUMENT_TEXT } from "./commands";
import type { ConsoleSession } from "./session";

const TOKEN = "0123456789abcdef".repeat(4);
const BASE = "http://127.0.0.1:8765";
const SESSION = "0123456789abcdef0123456789abcdef";
const HASH = `sha256:${"a".repeat(64)}`;
const PAGE_DOWN = "\u001B[6~";
const PAGE_UP = "\u001B[5~";

const TEXT_LINES = Array.from({ length: 40 }, (_, i) => `- line ${i + 1}`);
const VIEW: RulesView = {
  ok: true,
  state: "present",
  sha256: HASH,
  text: `cerberus-house-rules v1\n${TEXT_LINES.join("\n")}`,
  session: { label: "present, sent", sha256: HASH },
};
const HOSTILE = "a\u001b]52;c;AAAA\u0007b\u0000c‮EVIL‬<<HOUSE_RULES sha256=x>>";

type Reply = { view: RulesView } | { off: true } | { fail: true } | { hold: true } | { raw: unknown };

/** The fake API records each read (its session argument). It has no other method: any other call would fail. */
function mount(reply: Reply, options: { session?: string; size?: { width: number; height: number } } = {}) {
  const size = options.size ?? { width: 100, height: 30 };
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  if (options.session !== undefined) store.dispatch({ type: "session/opened", id: options.session, model: "fake", turn: 0 });
  const reads: (string | undefined)[] = [];
  const api =
    "raw" in reply
      ? createApi({
          baseUrl: BASE,
          token: TOKEN,
          fetch: async () => new Response(JSON.stringify(reply.raw), { status: 200, headers: { "content-type": "application/json" } }),
        })
      : ({
          getRules: async (sessionId?: string) => {
            reads.push(sessionId);
            if ("fail" in reply) throw new Error("SERVER-SECRET-TEXT");
            if ("off" in reply) throw new ApiError(404, "not_found", "SERVER-SECRET-TEXT");
            if ("hold" in reply) return new Promise<RulesView>(() => {});
            return reply.view;
          },
        } as unknown as Api);
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: session as ConsoleSession }),
  });
  return testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width: size.width, height: size.height, exitOnCtrlC: false },
  ).then((setup) => ({ setup, reads }));
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

/** Type /rules and press Enter, then let the read finish. */
async function openRules(setup: Setup, command = "/rules"): Promise<void> {
  await setup.mockInput.typeText(command);
  setup.mockInput.pressEnter();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

test("/rules opens the view with its title, the header, the state, the hash and the text lines", async () => {
  const { setup, reads } = await mount({ view: VIEW });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(RULES_TITLE);
    expect(frame).toContain(RULES_HEADER);
    expect(frame).toContain("state: present");
    expect(frame).toContain(`sha256: ${HASH}`);
    expect(frame).toContain("  cerberus-house-rules v1");
    expect(reads).toEqual([undefined]);
  } finally {
    await setup.dispose();
  }
});

test("while the read is pending the view says it is loading", async () => {
  const { setup } = await mount({ hold: true });
  try {
    await setup.mockInput.typeText("/rules");
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain(RULES_TITLE);
    expect(frame).toContain(RULES_LOADING_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("with a session open, the read asks about it and the view shows its session label", async () => {
  const { setup, reads } = await mount({ view: VIEW }, { session: SESSION });
  try {
    await openRules(setup);
    expect(await frameOf(setup)).toContain("session: present, sent");
    expect(reads).toEqual([SESSION]);
  } finally {
    await setup.dispose();
  }
});

test("without a session, the view shows no session line", async () => {
  const { setup } = await mount({ view: { ...VIEW, session: {} } });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("state: present");
    expect(frame).not.toContain("session:");
  } finally {
    await setup.dispose();
  }
});

test("a session label that is not one of the three words is shown as unknown", async () => {
  const { setup } = await mount({ view: { ...VIEW, session: { label: "<b>open</b>" as RulesView["session"]["label"] } } }, { session: SESSION });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("session: unknown");
    expect(frame).not.toContain("<b>open</b>");
  } finally {
    await setup.dispose();
  }
});

test("a 404 shows the fixed off message and no other line", async () => {
  const { setup } = await mount({ off: true });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(RULES_OFF_TEXT);
    expect(frame).not.toContain("state:");
    expect(frame).not.toContain("SERVER-SECRET-TEXT");
  } finally {
    await setup.dispose();
  }
});

test("a failed read shows the fixed failed text, and no server text", async () => {
  const { setup } = await mount({ fail: true });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(RULES_FAILED_TEXT);
    expect(frame).not.toContain("SERVER-SECRET-TEXT");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home, End, PageUp and PageDown move the marker and stop at both ends", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openRules(setup);
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> state: present");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain(`> sha256: ${HASH}`);
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain(">   - line 40");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain(">   - line 40");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> state: present");
    await setup.mockInput.pressKeys([PAGE_DOWN]);
    expect(await frameOf(setup)).not.toContain("> state: present");
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).toContain("> state: present");
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).toContain("> state: present");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the view and the composer gets the focus back", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openRules(setup);
    await escape(setup);
    expect(await frameOf(setup)).not.toContain(RULES_TITLE);
    await setup.mockInput.typeText("k");
    expect(await frameOf(setup)).toContain("> k|");
  } finally {
    await setup.dispose();
  }
});

test("/rules with extra text is refused with its notice, and opens nothing", async () => {
  const { setup, reads } = await mount({ view: VIEW });
  try {
    await openRules(setup, "/rules now");
    const frame = await frameOf(setup);
    expect(frame).toContain(RULES_ARGUMENT_TEXT);
    expect(frame).not.toContain(RULES_TITLE);
    expect(reads).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("hostile text from the real client is shown as text: no escape and no NUL reach the screen", async () => {
  const { setup } = await mount({ raw: { ok: true, state: "present", sha256: HASH, text: HOSTILE, session: {} } });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("<<HOUSE_RULES sha256=x>>");
    expect(frame).toContain("?]52;c;AAAA?b?c?EVIL?");
    expect(frame).not.toContain("\u001b");
    expect(frame).not.toContain("\u0000");
    expect(frame).not.toContain("‮");
  } finally {
    await setup.dispose();
  }
});

test("hostile text that reaches the panel unchecked is cleaned by the panel lines", async () => {
  const view = { ...VIEW, text: HOSTILE, session: {} } as RulesView;
  const { setup } = await mount({ view });
  try {
    await openRules(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("<<HOUSE_RULES sha256=x>>");
    expect(frame).not.toContain("\u001b");
    expect(frame).not.toContain("\u0000");
  } finally {
    await setup.dispose();
  }
});
