// The owner mark logic: state, line, choices, note check, request and failure text (ADR 0045 D2, D4, D5, D8).
import { expect, test } from "bun:test";
import type { FindingItem, FindingsList, OwnerMark } from "./api-schema.gen";
import { ApiError, NetworkError } from "./errors";
import { MARK_CHANGED_TEXT, MARK_ERROR_TEXT, MARK_FALLBACK_TEXT, MARK_NOTE_MAX } from "./mark-text";
import { checkNote, markChoices, markFailureText, markLine, markRequest, markState, marksEnabled, marksIgnored } from "./marks";

const HASH = "a".repeat(64);

const ITEM: FindingItem = {
  id: "triage:a1",
  kind: "triage",
  title: "Possible fraud on card",
  status: "finding",
  finding: true,
  cited: "1 of 1",
  subject: "rules",
  numbers: [],
  note: "",
  item_sha256: HASH,
};

function withMark(owner: OwnerMark): FindingItem {
  return { ...ITEM, owner_mark: owner };
}

const LIST: FindingsList = {
  ok: true,
  items: [],
  total: 0,
  truncated: false,
  skipped: 0,
  decisions: true,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
};

test("markState missing is none", () => {
  expect(markState(ITEM)).toBe("none");
  expect(markState(withMark({ mark: "none", at: "", note: "", state: "none" }))).toBe("none");
  expect(markState(withMark({ mark: "withdrawn", at: "2026-12-23T10:00:00Z", note: "", state: "none" }))).toBe("none");
});

test("markLine current shows the record-only display, and no line when there is no mark", () => {
  expect(markLine(ITEM)).toBeNull();
  const current = withMark({ mark: "approved", at: "2026-12-23T10:00:00Z", note: "", state: "current" });
  expect(markLine(current)).toBe("Owner mark: approved (record only)");
});

test("markLine changed is not shown as current alone", () => {
  const changed = withMark({ mark: "rejected", at: "2026-12-23T10:00:00Z", note: "", state: "changed" });
  expect(markState(changed)).toBe("changed");
  expect(markLine(changed)).toBe(`Owner mark: rejected (record only) (${MARK_CHANGED_TEXT})`);
});

test("markChoices withdraw only with a mark", () => {
  expect(markChoices(ITEM)).toEqual(["approved", "rejected"]);
  const current = withMark({ mark: "approved", at: "", note: "", state: "current" });
  const changed = withMark({ mark: "approved", at: "", note: "", state: "changed" });
  expect(markChoices(current)).toEqual(["approved", "rejected", "withdrawn"]);
  expect(markChoices(changed)).toEqual(["approved", "rejected", "withdrawn"]);
});

test("marksEnabled false when decisions false", () => {
  expect(marksEnabled({ ...LIST, decisions: false })).toBe(false);
  expect(marksEnabled(LIST)).toBe(true);
  expect(marksIgnored({ ...LIST, decisions: false, marks_ignored: true })).toBe(false);
});

test("marksEnabled false when ignored", () => {
  const ignored = { ...LIST, marks_ignored: true, marks_ignored_lines: 2 };
  expect(marksEnabled(ignored)).toBe(false);
  expect(marksIgnored(ignored)).toBe(true);
});

test("checkNote 201 chars refused", () => {
  expect(checkNote("x".repeat(201))).toBe(MARK_ERROR_TEXT.note_refused);
  expect(checkNote("é".repeat(201))).toBe(MARK_ERROR_TEXT.note_refused);
});

test("checkNote control char refused", () => {
  expect(checkNote("line\none")).toBe(MARK_ERROR_TEXT.note_refused);
  expect(checkNote("tab\there")).toBe(MARK_ERROR_TEXT.note_refused);
  expect(checkNote("esc \u001b[31m")).toBe(MARK_ERROR_TEXT.note_refused);
  expect(checkNote("bidi ‮")).toBe(MARK_ERROR_TEXT.note_refused);
});

test("checkNote 200 ok", () => {
  expect(checkNote("x".repeat(MARK_NOTE_MAX))).toBeNull();
  expect(checkNote("")).toBeNull();
  expect(checkNote("plain note, 12 digits 123456789012 are kept")).toBeNull();
});

test("markFailureText maps each code", () => {
  for (const code of Object.keys(MARK_ERROR_TEXT) as (keyof typeof MARK_ERROR_TEXT)[]) {
    expect(markFailureText(new ApiError(409, code, "server words"))).toBe(MARK_ERROR_TEXT[code]);
  }
});

test("markFailureText never returns server text", () => {
  expect(markFailureText(new ApiError(500, "unknown", "SERVER SECRET"))).toBe(MARK_FALLBACK_TEXT);
  expect(markFailureText(new ApiError(409, "item_changed", "SERVER SECRET"))).not.toContain("SERVER SECRET");
  expect(markFailureText(new NetworkError())).toBe(MARK_FALLBACK_TEXT);
  expect(markFailureText("not an error")).toBe(MARK_FALLBACK_TEXT);
});

test("markRequest uses item_sha256 and throws without it", () => {
  expect(markRequest(ITEM, "approved")).toEqual({ item_id: "triage:a1", item_sha256: HASH, mark: "approved" });
  expect(markRequest(ITEM, "rejected", "checked")).toEqual({ item_id: "triage:a1", item_sha256: HASH, mark: "rejected", note: "checked" });
  const { item_sha256: _drop, ...noHash } = ITEM;
  expect(() => markRequest(noHash as FindingItem, "approved")).toThrow(Error);
});
