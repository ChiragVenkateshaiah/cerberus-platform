// The terminal screen: keys, paste, scroll, quit and the right panel. A fake session records the sends.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import type { StreamEvent } from "console-client-core";
import { createConsoleStore, parseKeymap, type Api, type Keymap } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const PAGE_UP = "\u001B[5~";
const PAGE_DOWN = "\u001B[6~";

function fakeSession() {
  const sent: string[] = [];
  const fake = {
    running: false,
    cancels: 0,
    refuse: false,
    sent,
    async send(text: string, onAccept?: () => void) {
      // A refused send is not accepted, so onAccept does not run and the draft stays.
      if (fake.refuse) return;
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

async function mount(width: number, height: number, onQuit: () => void = () => {}, keys?: Keymap) {
  const session = fakeSession();
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={onQuit} keys={keys} />,
    { width, height, exitOnCtrlC: false },
  );
  return { setup, session, store };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

test("the top line and the footer show at start", async () => {
  const { setup } = await mount(100, 30);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("FAKE MODEL - synthetic text only");
    expect(frame).toContain("status: idle");
    expect(frame).toContain("model calls 0 of 12");
  } finally {
    await setup.dispose();
  }
});

test("the app passes the server scope to the status line", async () => {
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={fakeSession() as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} serverScope="generic" />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    expect(await frameOf(setup)).toContain("scope: generic");
  } finally {
    await setup.dispose();
  }
});

test("Enter sends the typed text and clears the draft", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("hello");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["hello"]);
    expect(await frameOf(setup)).toContain("> |");
  } finally {
    await setup.dispose();
  }
});

test("before the first turn the context line says no turn yet, not the empty meter (B9)", async () => {
  const { setup } = await mount(200, 40);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("context: no turn yet");
    expect(frame).not.toContain("- of - tokens (estimate)");
  } finally {
    await setup.dispose();
  }
});

test("the status line shows the token, call and cost meters, and a compaction line", async () => {
  const { setup, store } = await mount(200, 40);
  const sid = "b".repeat(32);
  try {
    store.dispatch({
      type: "models/loaded",
      models: [{ id: "fake", label: "Fake model", eval_status: "not-a-model", cost: "none (fake model)" }],
    });
    store.dispatch({ type: "session/created", id: sid, model: "fake" });
    const events: StreamEvent[] = [
      { type: "turn_started", turn: 1, seq: 101, model: "fake" },
      { type: "compaction", turn: 1, seq: 102, dropped: 2 },
      { type: "context", turn: 1, seq: 103, input_tokens: 812, limit_tokens: 12000, basis: "estimate" },
      { type: "turn_done", turn: 1, seq: 104, text: "all done", model_calls: 1 },
    ];
    for (const event of events) {
      store.dispatch({ type: "stream/event", event, sessionId: sid });
    }
    const frame = await frameOf(setup);
    expect(frame).toContain("812 of 12000 tokens (estimate) [#---------] 7%");
    expect(frame).toContain("model calls 1 of 12");
    expect(frame).toContain("model cost: none (fake model)");
    expect(frame).toContain("context compacted: 2 older outputs dropped");
  } finally {
    await setup.dispose();
  }
});

test("events from the store render in the timeline", async () => {
  const { setup, store } = await mount(100, 40);
  try {
    store.dispatch({ type: "session/created", id: "a".repeat(32), model: "m-test" });
    const events: StreamEvent[] = [
      { type: "turn_started", turn: 1, seq: 1, model: "m-test" },
      { type: "tool_call", turn: 1, seq: 2, call_id: "c1", name: "lookup", arguments: { q: "x" } },
      { type: "tool_result", turn: 1, seq: 3, call_id: "c1", name: "lookup", ok: true, text: "found it", truncated: false },
      { type: "turn_done", turn: 1, seq: 4, text: "all done", model_calls: 2 },
    ];
    for (const event of events) {
      store.dispatch({ type: "stream/event", event, sessionId: "a".repeat(32) });
    }
    // The ok block shows its head line with the ok glyph, and folds its body (card 21.20d, ADR 0050 D4).
    const folded = await frameOf(setup);
    expect(folded).toContain("+ [ok] lookup");
    expect(folded).not.toContain("result: found it");
    expect(folded).toContain("all done");
    expect(folded).toContain("model calls 2 of 12");
    // /tools opens every block, and a second /tools folds them again.
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    const opened = await frameOf(setup);
    expect(opened).toContain("arguments: q=x");
    expect(opened).toContain("result: found it");
  } finally {
    await setup.dispose();
  }
});

test("Escape cancels the running turn", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    // A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
    await setup.mockInput.pressKeys(["\u001B"]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await setup.renderOnce();
    expect(session.cancels).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("PageUp scrolls the timeline up and PageDown scrolls it back", async () => {
  const { setup, store } = await mount(100, 20);
  try {
    for (let turn = 1; turn <= 40; turn++) {
      store.dispatch({ type: "turn/submitted", turn, text: `line ${turn}` });
    }
    expect(await frameOf(setup)).toContain("line 40");
    await setup.mockInput.pressKeys([PAGE_UP]);
    await setup.renderOnce();
    expect(await frameOf(setup)).not.toContain("line 40");
    await setup.mockInput.pressKeys([PAGE_DOWN]);
    expect(await frameOf(setup)).toContain("line 40");
  } finally {
    await setup.dispose();
  }
});

test("Ctrl+C clears a non-empty draft first, then quits", async () => {
  let quits = 0;
  const { setup, session } = await mount(100, 30, () => {
    quits += 1;
  });
  try {
    await setup.mockInput.typeText("abc");
    setup.mockInput.pressCtrlC();
    expect(await frameOf(setup)).toContain("> |");
    expect(quits).toBe(0);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
    setup.mockInput.pressCtrlC();
    expect(quits).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("a paste keeps its line breaks, cleans ESC and inserts at the caret", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("a\r\nb\u001Bc\nd");
    const frame = await frameOf(setup);
    expect(frame).toContain("> a");
    expect(frame).toContain("b?c");
    expect(frame).toContain("d|");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["a\nb?c\nd"]);
  } finally {
    await setup.dispose();
  }
});

test("a paste longer than MAX_MESSAGE_BYTES is cut before send", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("x".repeat(5000));
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent[0]).toBe("x".repeat(4096));
  } finally {
    await setup.dispose();
  }
});

test("a paste past 4096 bytes leaves the draft at 4096 bytes before Enter", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("x".repeat(5000));
    await setup.mockInput.typeText("0123456789");
    const frame = await frameOf(setup);
    expect(frame).toContain("x|");
    expect(frame).not.toContain("0123456789");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent[0]).toBe("x".repeat(4096));
  } finally {
    await setup.dispose();
  }
});

test("repeated pastes never grow the draft past 4096 bytes before Enter", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("x".repeat(4000));
    await setup.mockInput.pasteBracketedText("y".repeat(500));
    await setup.mockInput.pasteBracketedText("z".repeat(50));
    const frame = await frameOf(setup);
    expect(frame).toContain("y|");
    expect(frame).not.toContain("z");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent[0]).toBe("x".repeat(4000) + "y".repeat(96));
    expect(new TextEncoder().encode(session.sent[0] ?? "").byteLength).toBe(4096);
  } finally {
    await setup.dispose();
  }
});

test("the right panel shows at 160 columns and not at 80", async () => {
  const wide = await mount(160, 30);
  try {
    expect(await frameOf(wide.setup)).toContain("CONTEXT");
  } finally {
    await wide.setup.dispose();
  }
  const narrow = await mount(80, 30);
  try {
    expect(await frameOf(narrow.setup)).not.toContain("CONTEXT");
  } finally {
    await narrow.setup.dispose();
  }
});

test("a full answer of MAX_ANSWER_CHARS shows to its end without ...", async () => {
  const { setup, store } = await mount(100, 80);
  try {
    // 60 lines of 52 characters: about 3100 characters, past the default 512 and 8 lines.
    const text = Array.from({ length: 60 }, (_, i) => `line ${i} ${"w".repeat(40)}`).join("\n");
    store.dispatch({ type: "session/created", id: "a".repeat(32), model: "m-test" });
    store.dispatch({ type: "stream/event", event: { type: "turn_done", turn: 1, seq: 2, text, model_calls: 1 } });
    const frame = await frameOf(setup);
    expect(frame).toContain("line 0 ");
    expect(frame).toContain("line 59 ");
    expect(frame).not.toContain("...");
  } finally {
    await setup.dispose();
  }
});

test("a draft of MAX_MESSAGE_BYTES shows its end and the caret, with a marker above the cut", async () => {
  const { setup } = await mount(100, 80);
  try {
    // "word " is 5 bytes: 800 words make 4000 bytes, under the 4096-byte limit with the end marker.
    await setup.mockInput.pasteBracketedText("word ".repeat(800) + "END");
    const frame = await frameOf(setup);
    expect(frame).toContain("END|");
    expect(frame).toContain("...");
  } finally {
    await setup.dispose();
  }
});

test("a full draft at 80x24 keeps the timeline, the status and the caret on screen", async () => {
  const { setup, store } = await mount(80, 24);
  try {
    store.dispatch({ type: "turn/submitted", turn: 1, text: "line one" });
    await setup.mockInput.pasteBracketedText("word ".repeat(800) + "END");
    const frame = await frameOf(setup);
    expect(frame).toContain("line one");
    expect(frame).toContain("status: idle");
    expect(frame).toContain("END|");
    expect(frame).toContain("...");
  } finally {
    await setup.dispose();
  }
});

test("a refused send keeps the draft", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    session.refuse = true;
    await setup.mockInput.typeText("abc");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
    expect(await frameOf(setup)).toContain("> abc|");
  } finally {
    await setup.dispose();
  }
});

test("keypad Enter sends like Enter", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("kp");
    await setup.mockInput.pressKeys(["\u001B[57414u"]);
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["kp"]);
  } finally {
    await setup.dispose();
  }
});

// The keymap (card 21.20i). Ctrl bytes need no wait: only a lone ESC byte waits for the parser's flush timer.
test("the default Ctrl+X chord cancels the running turn, and the default Ctrl+K opens the command menu", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys(["\u0018"]);
    await setup.renderOnce();
    expect(session.cancels).toBe(1);
    await setup.mockInput.pressKeys(["\u000b"]);
    expect(await frameOf(setup)).toContain("/sessions");
  } finally {
    await setup.dispose();
  }
});

test("the F1 chord opens the help dialog", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys(["\u001bOP"]);
    const frame = await frameOf(setup);
    // F1 opens the help overlay (ADR 0050 D5). Its first screen shows the chords; the commands are below it.
    expect(frame).toContain("Help");
    expect(frame).toContain("Chords");
    expect(frame).toContain("more lines. PageDown or j shows them.");
  } finally {
    await setup.dispose();
  }
});

test("a file chord runs its action, and the default of that action no longer does", async () => {
  const keys = parseKeymap({ cancel: "Ctrl+W" });
  const { setup, session } = await mount(100, 30, () => {}, keys);
  try {
    await setup.mockInput.pressKeys(["\u0018"]);
    await setup.renderOnce();
    expect(session.cancels).toBe(0);
    await setup.mockInput.pressKeys(["\u0017"]);
    await setup.renderOnce();
    expect(session.cancels).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("a chord is not typed text: Ctrl+K leaves the draft empty", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys(["\u000b"]);
    await setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

/** Press Escape and wait for the parser to flush the lone ESC byte (as commands.test does). */
async function pressEscape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

test("Alt+Enter adds a line break at the caret and Enter sends the whole draft (ADR 0047 D2)", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("one");
    setup.mockInput.pressEnter({ meta: true });
    await setup.mockInput.typeText("two");
    await setup.renderOnce();
    const frame = await frameOf(setup);
    expect(frame).toContain("> one");
    expect(frame).toContain("two|");
    expect(session.sent).toEqual([]);
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["one\ntwo"]);
  } finally {
    await setup.dispose();
  }
});

test("Alt+Enter and Enter both act on the caret, not the end of the draft", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("ab");
    setup.mockInput.pressArrow("left");
    setup.mockInput.pressEnter({ meta: true });
    await setup.renderOnce();
    const frame = await frameOf(setup);
    expect(frame).toContain("> a");
    expect(frame).toContain("|b");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["a\nb"]);
  } finally {
    await setup.dispose();
  }
});

test("Alt+Enter while a dialog is open adds nothing to the draft", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("/help");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    setup.mockInput.pressEnter({ meta: true });
    await setup.renderOnce();
    await pressEscape(setup);
    expect(session.sent).toEqual([]);
    expect(await frameOf(setup)).toContain("> |");
  } finally {
    await setup.dispose();
  }
});

test("a paste with line breaks while a dialog is open does not reach the draft", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("/help");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    await setup.mockInput.pasteBracketedText("zz\r\nyy");
    await pressEscape(setup);
    const frame = await frameOf(setup);
    expect(frame).not.toContain("zz");
    expect(frame).not.toContain("yy");
    expect(frame).toContain("> |");
  } finally {
    await setup.dispose();
  }
});

test("a paste with line breaks is kept while a turn runs, as typing is", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    session.running = true;
    await setup.mockInput.pasteBracketedText("first\nsecond");
    expect(await frameOf(setup)).toContain("second|");
  } finally {
    await setup.dispose();
  }
});

test("a long paste with line breaks is cut by bytes at 4096 before send", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    const text = "ab\n".repeat(2000);
    await setup.mockInput.pasteBracketedText(text);
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent[0]).toBe(text.slice(0, 4096));
    expect(new TextEncoder().encode(session.sent[0] ?? "").byteLength).toBe(4096);
  } finally {
    await setup.dispose();
  }
});

test("a lone CR becomes a line break, a NUL is one ?, and an escape sequence is text", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("a\rb\u0000c\u001b]52;c;SGVsbG8=\u0007");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["a\nb?c?]52;c;SGVsbG8=?"]);
  } finally {
    await setup.dispose();
  }
});

test("a fake delimiter is kept as text and a bare 12-digit number in a multi-line draft is masked", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("<<TOOL_OUTPUT id=x>>\n123456789012");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["<<TOOL_OUTPUT id=x>>\n<ACCOUNT_ID>"]);
  } finally {
    await setup.dispose();
  }
});

test("Up and Down do not move the caret or change a multi-line draft", async () => {
  const { setup, session } = await mount(100, 30);
  try {
    await setup.mockInput.pasteBracketedText("one\ntwo");
    setup.mockInput.pressArrow("up");
    setup.mockInput.pressArrow("down");
    await setup.renderOnce();
    expect(await frameOf(setup)).toContain("two|");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => session.sent.length === 1);
    expect(session.sent).toEqual(["one\ntwo"]);
  } finally {
    await setup.dispose();
  }
});

test("a draft of 12 lines shows the last rows with the caret, and a marker above the cut", async () => {
  const { setup } = await mount(100, 40);
  try {
    const lines = Array.from({ length: 12 }, (_, i) => `row${i}`);
    await setup.mockInput.pasteBracketedText(lines.join("\n"));
    const frame = await frameOf(setup);
    expect(frame).toContain("row11|");
    expect(frame).toContain("...");
    expect(frame).not.toContain("row0\n");
  } finally {
    await setup.dispose();
  }
});
