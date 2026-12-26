// The house rules view read (ADR 0046 D7, slice S4): a 404 shows the off sentence, a failed read shows its fixed text,
// the session label shows only when a session is open, and a reply after a close is dropped. The read is faked; no DOM.
import { expect, test } from "bun:test";
import { RULES_FAILED_TEXT, RULES_OFF_TEXT, type RulesView } from "console-client-core";
import { createRulesRead, type RulesShown, rulesReadShown } from "./rules-logic";

const HASH = `sha256:${"c".repeat(64)}`;
const VIEW = {
  ok: true,
  state: "present",
  sha256: HASH,
  text: "- cite the evidence id\n- say when evidence is missing",
  session: { label: "present, sent", sha256: HASH },
} as unknown as RulesView;

function setup(reply: () => Promise<{ ok: true; view: RulesView; session: boolean } | { ok: false; off: boolean }>) {
  const shown: (RulesShown | null)[] = [];
  const read = createRulesRead(reply, (value) => shown.push(value));
  return { read, shown };
}

test("open shows loading at once, then the ready view with its session flag", async () => {
  const { read, shown } = setup(async () => ({ ok: true, view: VIEW, session: true }));
  read.open();
  expect(shown).toEqual([{ state: "loading" }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown).toEqual([{ state: "loading" }, { state: "ready", view: VIEW, session: true }]);
});

test("a 404 shows the off state, and the read-panel text is the fixed off sentence", async () => {
  const { read, shown } = setup(async () => ({ ok: false, off: true }));
  read.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.at(-1)).toEqual({ state: "off" });
  expect(rulesReadShown(shown.at(-1) ?? null)).toEqual({ state: "failed", text: RULES_OFF_TEXT });
  expect(RULES_OFF_TEXT).toBe("house rules are off (start the server with --house-rules)");
});

test("another failure shows the failed state with its fixed text, and no server text", async () => {
  const { read, shown } = setup(async () => ({ ok: false, off: false }));
  read.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.at(-1)).toEqual({ state: "failed" });
  expect(rulesReadShown({ state: "failed" })).toEqual({ state: "failed", text: RULES_FAILED_TEXT });
});

test("a ready view shows the state, the hash, the session label and the cleaned text lines", () => {
  const shown = rulesReadShown({ state: "ready", view: VIEW, session: true });
  expect(shown).toEqual({
    state: "ready",
    lines: [
      "state: present",
      `sha256: ${HASH}`,
      "session: present, sent",
      "text:",
      "  - cite the evidence id",
      "  - say when evidence is missing",
    ],
    rows: [],
  });
  const noLabel = { ...VIEW, session: {} } as unknown as RulesView;
  const without = rulesReadShown({ state: "ready", view: noLabel, session: false });
  expect(without?.state === "ready" ? without.lines.join("\n") : "").not.toContain("session:");
});

test("the loading state has its own text and a closed view has no state", () => {
  expect(rulesReadShown({ state: "loading" })).toEqual({ state: "loading", text: "Reading the house rules. Escape closes." });
  expect(rulesReadShown(null)).toBeNull();
});

test("a double open keeps the second reply when the first reply comes last", async () => {
  const SECOND = { ...VIEW, state: "absent" } as unknown as RulesView;
  const releases: ((value: { ok: true; view: RulesView; session: boolean }) => void)[] = [];
  const { read, shown } = setup(() => new Promise((resolve) => releases.push(resolve)));
  read.open();
  read.open();
  releases[1]?.({ ok: true, view: SECOND, session: false });
  await new Promise((resolve) => setTimeout(resolve, 0));
  releases[0]?.({ ok: true, view: VIEW, session: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.at(-1)).toEqual({ state: "ready", view: SECOND, session: false });
});

test("a reply that comes after close is dropped", async () => {
  let release: (value: { ok: true; view: RulesView; session: boolean }) => void = () => {};
  const { read, shown } = setup(() => new Promise((resolve) => (release = resolve)));
  read.open();
  read.close();
  release({ ok: true, view: VIEW, session: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown).toEqual([{ state: "loading" }, null]);
});
