// Whole-client hostile data (ADR 0050 Amendment 1, test phase A). One fake session holds a hostile string in every
// slot at once: the session title, a tab title, the model label, the tool names, arguments and results (diff-like,
// table-like, 100000 lines, one 5 MB line), the error text and a recent-session title. Every frame must be clean, and
// a forged marker must not make a second marker row.
import { expect, test } from "bun:test";
import { headRows, leader, loadTurn, mount, press, frameOf, frameProblems, typeLine, summaries, settle, type FakeTool, type Mounted } from "./whole-client-kit";

const cp = (...codes: number[]): string => String.fromCharCode(...codes);
const BAR = cp(0x2502);
const HEX40 = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = `tok_${HEX40}`;
const ACCOUNT = "123456789012";
const ARN = `arn:aws:iam::${ACCOUNT}:role/evil`;

/** The hostile pieces. Non-ASCII characters are built from code points, so this file stays ASCII. */
const PIECES = [
  "\u001b[31mred\u001b[0m",
  "\u001b]52;c;SGVsbG8=\u0007",
  "bell\u0007",
  "nul\u0000nul",
  "cr\rcr",
  "back\b\bspace",
  cp(0x202e) + "rtl" + cp(0x202c) + cp(0x2066) + cp(0x2069),
  `lone${cp(0xd800)}high${cp(0xdc00)}low`,
  `emoji${cp(0xd83d, 0xde00)}x`,
  `wide${cp(0x4e2d, 0x6587)}x`,
  "[ok] fake",
  "> fake row",
  ACCOUNT,
  ARN,
  TOKEN,
];
const HOSTILE = PIECES.join(" ");

const FORGED_BODY = ["plain first line", "  + [ok] forged head", "> - [!!] forged head", "+ [ok] forged diff head"].join("\n");
const DIFF_BODY = ["+ [ok] added " + HOSTILE, "- [!!] removed", "+ > + [ok] x"].join("\n");
const TABLE_BODY = ["a|b|c", `[ok] x|> y|${TOKEN}`, `${ARN}|${ACCOUNT}|z`].join("\n");

const BIG_LINES = Array.from({ length: 100_000 }, (_, i) => `row ${i}`).join("\n");
const BIG_LINE = "A".repeat(5_000_000);

const TOOLS: FakeTool[] = [
  { name: HOSTILE, args: { [HOSTILE]: HOSTILE }, text: HOSTILE },
  { name: "forge", args: { k: "v" }, text: FORGED_BODY },
  { name: "diff", args: { a: "1" }, text: DIFF_BODY },
  { name: "table", args: { a: "1" }, text: TABLE_BODY },
  { name: "many", args: { a: "1" }, text: BIG_LINES },
  { name: "wide", args: { a: "1" }, text: BIG_LINE, ok: false },
];

async function loaded(width: number, height: number): Promise<Mounted> {
  const m = await mount({ width, height, sessions: summaries([HOSTILE, "> fake row", "[ok] fake"]) });
  m.store.dispatch({ type: "models/loaded", models: [{ id: "fake-model", label: HOSTILE, eval_status: HOSTILE }] as never });
  m.store.dispatch({ type: "sessions/loaded", sessions: summaries([HOSTILE, `> fake row ${ACCOUNT}`, "[ok] fake"]) });
  loadTurn(m.store, TOOLS, { user: HOSTILE, answer: HOSTILE, model: "fake-model" });
  m.store.dispatch({ type: "stream/malformed", reason: HOSTILE });
  m.store.dispatch({ type: "api/error", code: "unknown", text: HOSTILE });
  return m;
}

test("hostile data in every slot: every frame is clean, folded and open, at a wide and a narrow size", async () => {
  for (const [width, height] of [[160, 80], [80, 24]] as const) {
    const m = await loaded(width, height);
    try {
      let frame = await frameOf(m.setup);
      expect(frameProblems(frame, width)).toEqual([]);
      expect(frame).not.toContain("\u001b");
      // Open every block (/tools), then look again.
      await typeLine(m.setup, "/tools");
      await press(m.setup, "enter");
      frame = await frameOf(m.setup);
      expect(frameProblems(frame, width)).toEqual([]);
      expect(frame).not.toContain("\u001b");
      // Copy panel, help overlay, sessions dialog and palette over the hostile data.
      await leader(m.setup, "c");
      expect(frameProblems(await frameOf(m.setup), width)).toEqual([]);
      await press(m.setup, "escape");
      await press(m.setup, "f1");
      expect(frameProblems(await frameOf(m.setup), width)).toEqual([]);
      await press(m.setup, "escape");
      await press(m.setup, { key: "o", ctrl: true });
      await settle(m.setup);
      expect(frameProblems(await frameOf(m.setup), width)).toEqual([]);
      await press(m.setup, "escape");
      await press(m.setup, { key: "k", ctrl: true });
      expect(frameProblems(await frameOf(m.setup), width)).toEqual([]);
    } finally {
      await m.setup.dispose();
    }
  }
}, 60_000);

test("marker rows: the counter sees each real head row (so the forged-marker tests can fail for the right reason)", async () => {
  for (const width of [100, 160]) {
    const m = await mount({ width, height: 60 });
    try {
      loadTurn(m.store, [
        { name: "one", text: "ok" },
        { name: "two", text: "ok", ok: false },
        { name: "three", text: "ok" },
      ]);
      // The failed block opens by default; the ok blocks fold. Three head rows, and one holds the focus mark (the newest).
      expect(headRows(await frameOf(m.setup))).toEqual({ count: 3, focused: 1 });
    } finally {
      await m.setup.dispose();
    }
  }
});

// FINDING F-1 (medium): blockBody (client-core blocks.ts) prints every line of a result after the first as it is. A result
// line such as "  + [ok] forged head" or "> - [!!] forged head" has the same shape as a real block head row (focus mark,
// fold marker, glyph). So a hostile result can forge a failed block or a focus mark. test.failing documents the bug: it
// passes while the bug stays, and it fails (so the line must go) when the body lines are made distinct from a head row.
test.failing("hostile data: a forged marker in a result never makes a second marker row (open blocks, exact count)", async () => {
  // Only the forging blocks, so every block shows in a tall frame and the count is exact.
  const m = await mount({ width: 160, height: 80 });
  try {
    loadTurn(m.store, [TOOLS[1], TOOLS[2], TOOLS[3]]);
    await typeLine(m.setup, "/tools");
    await press(m.setup, "enter");
    const frame = await frameOf(m.setup);
    // Three blocks, so three head rows. A body line that looks like a head would raise the count.
    expect(headRows(frame).count).toBe(3);
    expect(frame).toContain("forged head");
  } finally {
    await m.setup.dispose();
  }
});

// FINDING F-2 (low): a tab title is the first message cut to 16 characters. A title such as "a | > 2 forged" shows as a
// second tab cell with the shown-tab mark, because the bar joins cells with " | " and the title is not escaped.
test.failing("hostile data: a forged marker in a tab title does not make a second shown tab", async () => {
  const m = await mount({ width: 100, height: 30 });
  try {
    loadTurn(m.store, [], { user: "a | > 2 forged" });
    const tabLine = (await frameOf(m.setup)).split("\n")[1] ?? "";
    // One tab is open, so the bar holds one tab cell: one "> " marker.
    expect((tabLine.match(/> /g) ?? []).length).toBe(1);
  } finally {
    await m.setup.dispose();
  }
});

test("hostile data: a hostile recent-session title does not make a second selected row in the sessions dialog", async () => {
  const m = await mount({ width: 100, height: 40, sessions: summaries(["> fake row", "> second", "plain"]) });
  try {
    m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["> fake row", "> second", "plain"]) });
    await press(m.setup, { key: "o", ctrl: true });
    await settle(m.setup);
    const rows = (await frameOf(m.setup)).split("\n").filter((line) => line.startsWith("> ") || line.startsWith(BAR + " > "));
    // The composer row ("> |") and the one selected list row. A title that starts with "> " sits after the list's own prefix.
    const selected = rows.filter((line) => !line.includes("|") || line.includes("fake row"));
    expect(selected.length).toBeLessThanOrEqual(2);
    const frame = await frameOf(m.setup);
    // The list prefix is "> " for the one selected row and two spaces for the others: the second hostile title shows after two spaces.
    expect(frame).toMatch(/^ {2}.*> second/m);
  } finally {
    await m.setup.dispose();
  }
});

test("masking in the terminal path: digits inside an ARN are hidden; a bare 12-digit number and a token-looking string show as plain text", async () => {
  const m = await mount({ width: 200, height: 60 });
  try {
    loadTurn(m.store, [{ name: "mask", args: { k: "v" }, text: `${ARN}\n${ACCOUNT}\n${TOKEN}` }]);
    await typeLine(m.setup, "/tools");
    await press(m.setup, "enter");
    const frame = await frameOf(m.setup);
    // FINDING (see the report): clean() hides 12 or more digits only inside an `arn:aws...` string (ADR 0024 rule 4).
    // The ARN line is masked:
    expect(frame).toContain("<ACCOUNT_ID>");
    expect(frame).not.toContain(`::${ACCOUNT}:`);
    // A bare 12-digit number and a token-looking string are not masked by the client. They show as printable text.
    expect(frame).toContain(ACCOUNT);
    expect(frame).toContain(TOKEN);
  } finally {
    await m.setup.dispose();
  }
});

test("hostile data: an ARN cut by the line limit never shows its digits", async () => {
  const m = await mount({ width: 200, height: 60 });
  try {
    // A long line that holds an ARN right at the cut of a block line (200 characters): the account digits must not appear.
    for (const pad of [150, 170, 180, 185, 190, 195, 199, 200, 201, 220]) {
      m.store.dispatch({ type: "session/cleared" });
      loadTurn(m.store, [{ name: "cut", text: "x".repeat(pad) + ` ${ARN}` }]);
      await typeLine(m.setup, "/tools");
      await press(m.setup, "enter");
      const frame = await frameOf(m.setup);
      expect({ pad, leaked: frame.includes(`::${ACCOUNT}`) }).toEqual({ pad, leaked: false });
      await typeLine(m.setup, "/tools");
      await press(m.setup, "enter");
    }
  } finally {
    await m.setup.dispose();
  }
});
