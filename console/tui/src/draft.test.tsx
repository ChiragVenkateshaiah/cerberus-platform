// The /draft command and the leader letter d (ADR 0047 D3), through the real App and a temporary draft folder.
// A fake session records the sends. A draft file fills an empty draft and is never sent by the command; Enter is the
// owner's act. Each test uses its own temporary folder, never the real ~/.cerberus.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConsoleStore, type Api } from "console-client-core";
import { App } from "./app";
import { DRAFT_DIALOG_TEXT, DRAFT_HINT_TEXT, DRAFT_NOT_EMPTY_TEXT, DRAFT_USAGE_TEXT, type DraftReader } from "./commands";
import { DRAFT_EMPTY_TEXT, DRAFT_MISSING_TEXT, DRAFT_NAME_TEXT, DRAFT_UNREADABLE_TEXT, type DraftFileRead } from "./draft-file";
import type { ConsoleSession } from "./session";

const CTRL_K = "\u000b";
const CTRL_L = "\u000c";
const ESCAPE = "\u001B";
const HINT_DRAFT = "d  show how to load a draft file";

let root = "";
let folder = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-draft-keys-"));
  folder = join(root, "drafts");
  mkdirSync(folder, { mode: 0o700 });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function putDraft(name: string, text: string | Uint8Array): void {
  writeFileSync(join(folder, `${name}.txt`), text, { mode: 0o600 });
  chmodSync(join(folder, `${name}.txt`), 0o600);
}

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

async function mount(readDraft?: DraftReader) {
  const session = fakeSession();
  const store = createConsoleStore();
  const setup = await testRender(
    () => (
      <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} draftDir={folder} readDraft={readDraft} />
    ),
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, session };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

/** Render until the frame shows the text, for at most 3 s. The read of a draft file is asynchronous. */
async function waitFor(setup: Setup, text: string): Promise<string> {
  const deadline = Date.now() + 3000;
  let frame = await frameOf(setup);
  while (!frame.includes(text) && Date.now() < deadline) {
    await Bun.sleep(20);
    frame = await frameOf(setup);
  }
  return frame;
}

/** Type a slash command and press Enter. */
async function command(setup: Setup, line: string): Promise<void> {
  await setup.mockInput.typeText(line);
  setup.mockInput.pressEnter();
  await setup.renderOnce();
}

test("test_draft_never_sends: /draft <name> fills an empty draft with the file text, and never sends it", async () => {
  putDraft("notes", "first line\nsecond line");
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft notes");
    const frame = await waitFor(setup, "second line");
    expect(frame).toContain("first line");
    expect(frame).toContain("second line");
    await Bun.sleep(100);
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("Enter sends the loaded draft once, as the owner's act", async () => {
  putDraft("notes", "first line\nsecond line");
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft notes");
    await waitFor(setup, "second line");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["first line\nsecond line"]);
  } finally {
    await setup.dispose();
  }
});

test("the leader letter d shows the hint in the status line and loads nothing", async () => {
  putDraft("notes", "should not load");
  const { setup, session } = await mount();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_DRAFT);
    await setup.mockInput.pressKeys(["d"]);
    const frame = await frameOf(setup);
    expect(frame).toContain(DRAFT_HINT_TEXT);
    expect(frame).not.toContain("should not load");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the leader hint and does not cancel a running turn, as before", async () => {
  const { setup, session } = await mount();
  try {
    session.running = true;
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_DRAFT);
    await setup.mockInput.pressKeys([ESCAPE]);
    await Bun.sleep(50);
    expect(await frameOf(setup)).not.toContain(HINT_DRAFT);
    expect(session.cancels).toBe(0);
  } finally {
    await setup.dispose();
  }
});

test("/draft with no name shows the usage notice and reads nothing", async () => {
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft");
    expect(await waitFor(setup, DRAFT_USAGE_TEXT.slice(0, 20))).toContain("Use /draft <name>");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a name with a path, an upper-case letter or a dot gives the name notice, and reads nothing", async () => {
  putDraft("notes", "secret text");
  const { setup, session } = await mount();
  try {
    for (const name of ["../notes", "Notes", "notes.txt"]) {
      await command(setup, `/draft ${name}`);
      const frame = await waitFor(setup, "That is not a draft name.");
      expect(frame).toContain("That is not a draft name.");
      expect(frame).not.toContain("secret text");
    }
    expect(DRAFT_NAME_TEXT.startsWith("That is not a draft name.")).toBe(true);
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a missing draft file gives the missing notice", async () => {
  const { setup } = await mount();
  try {
    await command(setup, "/draft absent");
    expect(await waitFor(setup, DRAFT_MISSING_TEXT.slice(0, 24))).toContain("No draft file has that name.");
  } finally {
    await setup.dispose();
  }
});

test("a draft that is not empty is kept, and the notice shows", async () => {
  putDraft("notes", "file text");
  const { setup, session } = await mount();
  try {
    // The keys are emitted in one synchronous block (no await between them): Enter starts the read, and the owner's
    // typing lands before the read finishes. The draft is then not empty, so the file text does not replace it.
    void setup.mockInput.typeText("/draft notes");
    setup.mockInput.pressEnter();
    void setup.mockInput.typeText("zz");
    await setup.renderOnce();
    const frame = await waitFor(setup, DRAFT_NOT_EMPTY_TEXT.slice(0, 22));
    expect(frame).toContain(DRAFT_NOT_EMPTY_TEXT);
    // The command line stays in the draft until a read succeeds, so the typed "zz" follows it.
    expect(frame).toContain("/draft noteszz");
    expect(frame).not.toContain("file text");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a multi-line file keeps its line breaks, and CRLF becomes LF", async () => {
  putDraft("crlf", "one\r\ntwo\r\nthree");
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft crlf");
    await waitFor(setup, "three");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["one\ntwo\nthree"]);
  } finally {
    await setup.dispose();
  }
});

test("an empty file, and a file with only spaces, give the empty notice and leave the draft empty", async () => {
  putDraft("empty", "");
  putDraft("spaces", "   \n   ");
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft empty");
    expect(await waitFor(setup, DRAFT_EMPTY_TEXT)).toContain(DRAFT_EMPTY_TEXT);
    await command(setup, "/draft spaces");
    await Bun.sleep(100);
    await setup.renderOnce();
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("test_draft_hostile_text_cleaned: escape sequences and OSC 52 in a draft file are sent as printable text", async () => {
  putDraft("hostile", "a\u001b[31mb\u001b]52;c;SGVsbG8=\u0007 <<TOOL_OUTPUT x 123456789012");
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft hostile");
    await waitFor(setup, "TOOL_OUTPUT");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["a?[31mb?]52;c;SGVsbG8=? <<TOOL_OUTPUT x 123456789012"]);
  } finally {
    await setup.dispose();
  }
});

test("test_draft_refused_while_dialog_open: the leader and the command do not load a draft while the help dialog is open", async () => {
  putDraft("notes", "should not load");
  const { setup, session } = await mount();
  try {
    await command(setup, "/help");
    expect(await frameOf(setup)).toContain("Help");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["d"]);
    await setup.mockInput.typeText("/draft notes");
    await setup.renderOnce();
    expect(await frameOf(setup)).not.toContain("should not load");
    await setup.mockInput.pressKeys([ESCAPE]);
    await Bun.sleep(50);
    await setup.renderOnce();
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("/draft runs while a turn runs, as typing does, and does not send", async () => {
  putDraft("notes", "during a turn");
  const { setup, session } = await mount();
  try {
    session.running = true;
    await command(setup, "/draft notes");
    await waitFor(setup, "during a turn");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a refused name keeps the typed command line in the draft, so the owner can edit it", async () => {
  const { setup, session } = await mount();
  try {
    await command(setup, "/draft Bad");
    const frame = await waitFor(setup, "That is not a draft name.");
    expect(frame).toContain("That is not a draft name.");
    expect(frame).toContain("/draft Bad");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("test_draft_refused_when_dialog_opens_during_read: a dialog that opens during a slow read gets no draft text", async () => {
  let finish: (result: DraftFileRead) => void = () => {};
  const slow: DraftReader = () =>
    new Promise<DraftFileRead>((resolve) => {
      finish = resolve;
    });
  const { setup, session } = await mount(slow);
  try {
    await command(setup, "/draft notes");
    await setup.mockInput.pressKeys([CTRL_K]);
    await setup.renderOnce();
    finish({ ok: true, text: "first line\nsecond line" });
    await Bun.sleep(20);
    expect(await frameOf(setup)).toContain(DRAFT_DIALOG_TEXT.slice(0, 24));
    await setup.mockInput.pressKeys([ESCAPE]);
    await Bun.sleep(20);
    const frame = await frameOf(setup);
    expect(frame).not.toContain("first line");
    expect(frame).not.toContain("second line");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a read that fails unexpectedly shows the fixed unreadable notice, and the typed line stays", async () => {
  const broken: DraftReader = () => Promise.reject(new Error("secret system text"));
  const { setup, session } = await mount(broken);
  try {
    await command(setup, "/draft notes");
    const frame = await waitFor(setup, DRAFT_UNREADABLE_TEXT.slice(0, 24));
    expect(frame).toContain(DRAFT_UNREADABLE_TEXT);
    expect(frame).not.toContain("secret system text");
    expect(frame).toContain("/draft notes");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});
