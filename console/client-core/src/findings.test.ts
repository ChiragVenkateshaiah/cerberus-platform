// The findings text: one row per item, the detail, and the notices. Status is shown as recorded.
import { expect, test } from "bun:test";
import type { FindingItem, OwnerMark } from "./api-schema.gen";
import { findingDetail, findingLine, findingText, skippedText, truncatedText } from "./findings";

const cp = (hex: string): string => String.fromCharCode(Number.parseInt(hex, 16));

const ITEM: FindingItem = {
  id: "triage:a1",
  kind: "triage",
  title: "Possible fraud on card",
  status: "finding",
  finding: true,
  cited: "1 of 1",
  subject: "rules",
  numbers: [{ label: "rows", value: "12" }],
  note: "Checked by hand.",
};

test("a row shows the kind, the recorded status, the finding, the cited count, the subject and the title", () => {
  expect(findingLine(ITEM)).toBe("triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Possible fraud on card");
});

test("the finding reads yes, no, or not recorded when the field is missing", () => {
  expect(findingText(ITEM)).toBe("yes");
  expect(findingText({ ...ITEM, finding: false })).toBe("no");
  const missing: FindingItem = { ...ITEM };
  delete missing.finding;
  expect(findingText(missing)).toBe("not recorded");
  expect(findingLine({ ...ITEM, cited: "" })).toContain("cited: not recorded");
});

test("the status is shown as recorded, and a title that says approved stays title text", () => {
  const line = findingLine({ ...ITEM, status: "reviewed", title: "approved by the owner" });
  expect(line).toContain("status: reviewed");
  expect(line).not.toContain("status: approved");
  expect(line.endsWith("approved by the owner")).toBe(true);
});

test("a row is one line, even when the title holds a newline, an escape code, a bidi mark or a long run", () => {
  const hostile = {
    ...ITEM,
    title: `line one\nline two \u001b[31m${cp("202E")}evil ${cp("202C")}${"x".repeat(10_000)}`,
    subject: "a\nb",
  };
  const line = findingLine(hostile);
  expect(line).not.toContain("\n");
  expect(line).toMatch(/^[\x20-\x7e]*$/);
  expect(line).toContain("line one line two");
});

test("the detail adds the id, one line per number and the note, each cleaned", () => {
  const lines = findingDetail({
    ...ITEM,
    numbers: [
      { label: "rows", value: "12" },
      { label: "bad\u001b", value: "3\n4" },
    ],
    note: "first\nsecond",
  });
  expect(lines).toEqual([
    findingLine(ITEM),
    "id: triage:a1",
    "rows: 12",
    "bad?: 3 4",
    "note: first",
    "second",
  ]);
  for (const line of lines) expect(line).toMatch(/^[\x20-\x7e]*$/);
});

test("the detail says not recorded for an empty note and for no numbers", () => {
  const lines = findingDetail({ ...ITEM, numbers: [], note: "" });
  expect(lines).toContain("numbers: not recorded");
  expect(lines).toContain("note: not recorded");
});

test("a 10 KB note stays one line of text in the detail", () => {
  const lines = findingDetail({ ...ITEM, note: "n".repeat(10_000) });
  expect(lines.at(-1)).toBe(`note: ${"n".repeat(10_000)}`);
});

test("the skipped and truncated notices", () => {
  expect(skippedText(2)).toBe("2 files skipped");
  expect(truncatedText(50, 120)).toBe("Showing 50 of 120 findings.");
});

test("the detail shows the owner mark on its own line, and the status stays as recorded", () => {
  const owner: OwnerMark = { mark: "approved", at: "2026-12-23T10:00:00Z", note: "", state: "current" };
  const marked: FindingItem = { ...ITEM, item_sha256: "a".repeat(64), owner_mark: owner };
  const lines = findingDetail(marked);
  expect(lines).toContain("mark: Owner mark: approved (record only)");
  expect(lines[0]).toBe(findingLine(marked));
  expect(findingLine(marked)).toContain("status: finding");
  expect(findingLine(marked)).not.toContain("Owner mark");
  expect(findingDetail(ITEM).some((line) => line.startsWith("mark:"))).toBe(false);
});
