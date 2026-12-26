// The house rules view text (ADR 0046 D7, slice S4). The lines and rows are data only; hostile text stays literal text.
import { expect, test } from "bun:test";
import type { RulesView } from "./api-schema.gen";
import { RULES_NO_SESSION_TEXT, RULES_OFF_TEXT, rulesLines, rulesRows } from "./rules-view";

const HASH = `sha256:${"a".repeat(64)}`;

function view(over: Partial<RulesView> = {}): RulesView {
  return { ok: true, state: "present", sha256: HASH, text: "- cite the evidence id", session: {}, ...over } as RulesView;
}

test("the off text is the fixed sentence of the start flag", () => {
  expect(RULES_OFF_TEXT).toBe("house rules are off (start the server with --house-rules)");
});

test("the lines show the state and the hash, and a reason only when the server sends one", () => {
  expect(rulesLines(view(), false)).toEqual([`State: present`, `Hash: ${HASH}`, RULES_NO_SESSION_TEXT]);
  expect(rulesLines(view({ state: "absent", sha256: "absent", reason: "masked" }), false)).toEqual([
    "State: absent",
    "Hash: absent",
    "Reason: masked",
    RULES_NO_SESSION_TEXT,
  ]);
});

test("an open session shows its label and its hash, or says none is recorded", () => {
  const recorded = view({ session: { label: "present, sent", sha256: HASH } });
  expect(rulesLines(recorded, true)).toEqual([`State: present`, `Hash: ${HASH}`, "Session label: present, sent", `Session hash: ${HASH}`]);
  expect(rulesLines(view(), true)).toEqual([`State: present`, `Hash: ${HASH}`, "Session label: none recorded", "Session hash: none recorded"]);
});

test("the rows are the lines of the text, and an empty text has no row", () => {
  expect(rulesRows(view({ text: "- one\n- two" }))).toEqual(["- one", "- two"]);
  expect(rulesRows(view({ text: "" }))).toEqual([]);
});

test("hostile text stays literal in the rows: escape, OSC 52, bidi, NUL and a fake delimiter", () => {
  const hostile = "- \u001b[31m x\n- \u001b]52;c;AAAA\u0007\n- ‮ rev\n- \u0000 nul\n- <<HOUSE_RULES sha256=x>>";
  expect(rulesRows(view({ text: hostile }))).toEqual(hostile.split("\n"));
});
