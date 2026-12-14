// ADR 0040: SafeText shows hostile text as "?" and cuts long text with "...".
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { boundText, DEFAULT_MAX_CHARS, DEFAULT_MAX_LINES, SafeText } from "./safe";

// Escape sequences, OSC 52 clipboard write, bidi override, C1 control, zero width, emoji.
const HOSTILE = [
  "\x1b[31mRED\x1b[0m",
  "\x1b]52;c;SGVsbG8=\x07",
  "\u202Eevil",
  "\u0085C1",
  "zero\u200Bwidth",
  "smile \u{1F600}",
].join("\n");

async function frameOf(value: string, width: number, height: number, maxLines?: number, maxChars?: number) {
  const setup = await testRender(
    () => <SafeText value={value} fg="#ffffff" maxLines={maxLines} maxChars={maxChars} />,
    { width, height },
  );
  try {
    await setup.renderOnce();
    return setup.captureCharFrame();
  } finally {
    await setup.dispose();
  }
}

test("hostile characters show as ? and no control or bidi character reaches the frame", async () => {
  const frame = await frameOf(HOSTILE, 80, 20);
  expect(frame).toContain("?[31mRED?[0m");
  expect(frame).toContain("?]52;c;SGVsbG8=?");
  expect(frame).toContain("?evil");
  expect(frame).toContain("?C1");
  expect(frame).toContain("zero?width");
  expect(frame).toContain("smile ?");
  for (const bad of ["\x1b", "\x07", "\u0085", "\u202E", "\u200B", "\u{1F600}"]) {
    expect(frame).not.toContain(bad);
  }
});

test("long text is cut to the character limit and ends with ...", async () => {
  const frame = await frameOf("x".repeat(600), 60, 5, undefined, 40);
  expect(frame).toContain("x".repeat(40) + "...");
  expect(frame).not.toContain("x".repeat(41));
});

test("text over the line limit is cut after the last kept line", async () => {
  const frame = await frameOf("one\ntwo\nthree\nfour\nfive", 40, 8, 3);
  expect(frame).toContain("three...");
  expect(frame).not.toContain("four");
});

test("long lines wrap at word boundaries", async () => {
  const frame = await frameOf("alpha beta gamma delta epsilon", 12, 10);
  const lines = frame.split("\n").map((line) => line.trim());
  expect(lines).toContain("alpha beta");
  expect(lines).toContain("gamma delta");
  expect(lines).toContain("epsilon");
});

test("boundText applies the default limits and adds no ... when nothing is cut", () => {
  expect(boundText("short")).toBe("short");
  const long = boundText("y".repeat(DEFAULT_MAX_CHARS + 50));
  expect(long).toBe("y".repeat(DEFAULT_MAX_CHARS) + "...");
  const many = boundText(Array.from({ length: DEFAULT_MAX_LINES + 2 }, (_, i) => `l${i}`).join("\n"));
  expect(many.endsWith("...")).toBe(true);
  expect(many.split("\n").length).toBe(DEFAULT_MAX_LINES);
});
