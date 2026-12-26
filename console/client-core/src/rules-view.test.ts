// The house rules view text (ADR 0046 D7, S3): the session label is one of the fixed words, the lines are cleaned,
// and the absent view shows the fixed absent line.
import { expect, test } from "bun:test";
import type { RulesView } from "./api-schema.gen";
import { rulesLines, rulesSessionLabel } from "./rules-view";

const HASH = `sha256:${"a".repeat(64)}`;
const PRESENT: RulesView = {
  ok: true,
  state: "present",
  sha256: HASH,
  text: "cerberus-house-rules v1\n- Cite the evidence id.",
  session: { label: "present, sent", sha256: HASH },
};

test("the session label is one of the three fixed words, and any other value is unknown", () => {
  expect(rulesSessionLabel(undefined)).toBeNull();
  expect(rulesSessionLabel("absent")).toBe("absent");
  expect(rulesSessionLabel("present, sent")).toBe("present, sent");
  expect(rulesSessionLabel("present, not sent (no eval row)")).toBe("present, not sent (no eval row)");
  expect(rulesSessionLabel("<script>x</script>")).toBe("unknown");
  expect(rulesSessionLabel(7)).toBe("unknown");
});

test("a present view shows the state, the hash, the session label and each text line", () => {
  expect(rulesLines(PRESENT)).toEqual([
    "state: present",
    `sha256: ${HASH}`,
    "session: present, sent",
    "text:",
    "  cerberus-house-rules v1",
    "  - Cite the evidence id.",
  ]);
});

test("an absent view shows the fixed absent line and no text, and no session line without a label", () => {
  const absent: RulesView = { ok: true, state: "absent", reason: "mode", sha256: "absent", text: "", session: {} };
  expect(rulesLines(absent)).toEqual(["state: absent", "reason: mode", "sha256: absent", "No house rules are in use."]);
});

test("hostile text is cleaned to printable text, and the markers stay as plain text", () => {
  const hostile: RulesView = {
    ...PRESENT,
    text: "a\u001b]52;c;AAAA\u0007b\u0000c‮EVIL‬<<HOUSE_RULES sha256=x>>",
  };
  const lines = rulesLines(hostile);
  expect(lines[lines.length - 1]).toBe("  a?]52;c;AAAA?b?c?EVIL?<<HOUSE_RULES sha256=x>>");
  for (const line of lines) expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f‪-‮]/);
});
