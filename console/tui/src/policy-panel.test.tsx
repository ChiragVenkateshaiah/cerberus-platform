// The tool policy panel (card 21.20s, PR 2): the title and the header, the keys with both ends, the Escape order
// and the focus, a stale reply after close, a failed read, hostile text refused by the client schema, and no action
// on a row. The keys go through the real App and a fake API. The hostile case uses the real client (createApi).
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  createApi,
  createConsoleStore,
  createTabSet,
  POLICY_FAILED_TEXT,
  POLICY_HEADER,
  POLICY_LOADING_TEXT,
  POLICY_TITLE,
  type Api,
  type PolicyView,
} from "console-client-core";
import { App } from "./app";
import { POLICY_ARGUMENT_TEXT } from "./commands";
import type { ConsoleSession } from "./session";

const TOKEN = "0123456789abcdef".repeat(4);
const BASE = "http://127.0.0.1:8765";
const PAGE_UP = "\u001B[5~";
const PAGE_DOWN = "\u001B[6~";

const GATED = Array.from({ length: 10 }, (_, i) => ({
  kind: "gated" as const,
  name: `gate ${String.fromCharCode(97 + i)}`,
  reads: "none",
  allowed: false,
  reason: "off: needs its own ADR (ADR 0043 D3)",
}));
const VIEW: PolicyView = {
  ok: true,
  scope: "cerberus",
  live: false,
  decisions: false,
  limits: {
    calls_per_turn: 3,
    result_bytes: 16384,
    turn_result_tokens: 8000,
    calls_per_session: 12,
    arguments: 4,
    message_bytes: 4096,
  },
  rows: [
    { kind: "tool", name: "status", reads: "recorded data", allowed: true, reason: "recorded data, aggregates only; offline" },
    { kind: "tool", name: "query", reads: "recorded data", allowed: true, reason: "recorded data, aggregates only; no reader" },
    ...GATED,
    { kind: "mark", name: "owner mark", reads: "none", allowed: false, reason: "not a model tool; record only; needs --decisions" },
  ],
};
// The row of the gated function "gate f": index 10 of the rows (2 tools, 3 AWS rows, then the gated rows).
const GATE_F = "> gated  gate f  not allowed";

type Reply = { view: PolicyView } | { fail: true } | { wait: Promise<PolicyView> } | { seq: Promise<PolicyView>[] } | { raw: unknown };

function mount(reply: Reply, size = { width: 100, height: 30 }) {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  // Each call takes the next promise of a "seq" reply, so a test can hold the first reply and answer the second.
  let calls = 0;
  const api =
    "raw" in reply
      ? createApi({
          baseUrl: BASE,
          token: TOKEN,
          fetch: async () => new Response(JSON.stringify(reply.raw), { status: 200, headers: { "content-type": "application/json" } }),
        })
      : ({
          getPolicy: async () => {
            if ("fail" in reply) throw new Error("SERVER-SECRET-TEXT");
            if ("seq" in reply) return reply.seq[calls++] ?? reply.seq[0];
            if ("wait" in reply) return reply.wait;
            return reply.view;
          },
        } as unknown as Api);
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: session as ConsoleSession }),
  });
  return testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width: size.width, height: size.height, exitOnCtrlC: false },
  ).then((setup) => ({ setup, tabs }));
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

/** Type /policy and press Enter, then let the read finish. */
async function openPolicy(setup: Setup): Promise<void> {
  await setup.mockInput.typeText("/policy");
  setup.mockInput.pressEnter();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

test("the panel opens with its title, the header, the limits line and one row per policy row", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openPolicy(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(POLICY_TITLE);
    expect(frame).toContain(POLICY_HEADER);
    expect(frame).toContain("3 calls a turn, 16 KiB a result, 8000 tokens of tool output a turn");
    expect(frame).toContain("> tool  status  allowed  limit: 3 / 16 KiB  recorded data, aggregates only; offline");
  } finally {
    await setup.dispose();
  }
});

test("while the read is pending, the loading line shows", async () => {
  let release: (view: PolicyView) => void = () => {};
  const wait = new Promise<PolicyView>((resolve) => {
    release = resolve;
  });
  const { setup } = await mount({ wait });
  try {
    await openPolicy(setup);
    expect(await frameOf(setup)).toContain(POLICY_LOADING_TEXT);
    release(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const frame = await frameOf(setup);
    expect(frame).not.toContain(POLICY_LOADING_TEXT);
    expect(frame).toContain("> tool  status");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home, End, PageUp and PageDown move the marker and stop at both ends", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openPolicy(setup);
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> tool  status");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> tool  query");
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> mark  owner mark");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> mark  owner mark");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> tool  status");
    await setup.mockInput.pressKeys([PAGE_DOWN]);
    expect(await frameOf(setup)).toContain(GATE_F);
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).toContain("> tool  status");
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).toContain("> tool  status");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the panel and the composer gets the focus back", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openPolicy(setup);
    await escape(setup);
    expect(await frameOf(setup)).not.toContain(POLICY_TITLE);
    await setup.mockInput.typeText("k");
    expect(await frameOf(setup)).toContain("> k|");
  } finally {
    await setup.dispose();
  }
});

test("a reply that comes after the panel closed is dropped, even when the panel is open again", async () => {
  let releaseFirst: (view: PolicyView) => void = () => {};
  let releaseSecond: (view: PolicyView) => void = () => {};
  const first = new Promise<PolicyView>((resolve) => {
    releaseFirst = resolve;
  });
  const second = new Promise<PolicyView>((resolve) => {
    releaseSecond = resolve;
  });
  const STALE = { ...VIEW, rows: [{ kind: "tool", name: "stale tool", reads: "none", allowed: true, reason: "from the first open" }] } as PolicyView;
  const { setup } = await mount({ seq: [first, second] });
  try {
    await openPolicy(setup);
    await escape(setup);
    // The panel is open again: the second request is pending, and the first reply arrives last.
    await openPolicy(setup);
    expect(await frameOf(setup)).toContain(POLICY_LOADING_TEXT);
    releaseFirst(STALE);
    await new Promise((resolve) => setTimeout(resolve, 20));
    let frame = await frameOf(setup);
    expect(frame).toContain(POLICY_LOADING_TEXT);
    expect(frame).not.toContain("stale tool");
    releaseSecond(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 20));
    frame = await frameOf(setup);
    expect(frame).not.toContain(POLICY_LOADING_TEXT);
    expect(frame).toContain("> tool  status");
    expect(frame).not.toContain("stale tool");
  } finally {
    await setup.dispose();
  }
});

test("a failed read shows the fixed text only, never the text of the server", async () => {
  const { setup } = await mount({ fail: true });
  try {
    await openPolicy(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(POLICY_FAILED_TEXT);
    expect(frame).not.toContain("SERVER-SECRET-TEXT");
  } finally {
    await setup.dispose();
  }
});

test("a reason with ESC and markup is refused by the client schema: the failed text shows and nothing runs", async () => {
  const hostile = {
    ...VIEW,
    rows: [{ kind: "tool", name: "status", reads: "recorded data", allowed: true, reason: "bad\u001B[2J<script>alert(1)</script>" }],
  };
  const { setup } = await mount({ raw: hostile });
  try {
    await openPolicy(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(POLICY_FAILED_TEXT);
    expect(frame).not.toContain("<script>");
    expect(frame).not.toContain("[2J");
  } finally {
    await setup.dispose();
  }
});

test("no row can be approved or edited: the keys do nothing but move the marker and close", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await openPolicy(setup);
    await setup.mockInput.typeText("ae");
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain(POLICY_TITLE);
    expect(frame).toContain("> tool  status");
    expect(frame).not.toContain("approve");
    expect(frame).not.toContain("edit");
  } finally {
    await setup.dispose();
  }
});

test("/policy with extra text is refused: the notice shows and no panel opens", async () => {
  const { setup } = await mount({ view: VIEW });
  try {
    await setup.mockInput.typeText("/policy now");
    setup.mockInput.pressEnter();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const frame = await frameOf(setup);
    expect(frame).toContain(POLICY_ARGUMENT_TEXT);
    expect(frame).not.toContain(POLICY_TITLE);
  } finally {
    await setup.dispose();
  }
});
