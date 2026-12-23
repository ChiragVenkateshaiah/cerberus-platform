// The mark text: the fixed line, the labels, the error texts, and the words that must stay out (ADR 0045 D2, D8).
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ERROR_CODES } from "./errors";
import {
  MARK_APPROVE_LABEL,
  MARK_CHANGED_TEXT,
  MARK_DIALOG_TITLE,
  MARK_ERROR_TEXT,
  MARK_FALLBACK_TEXT,
  MARK_FIXED_LINE,
  MARK_IGNORED_TEXT,
  MARK_NO_LABEL,
  MARK_NOTE_LABEL,
  MARK_NOTE_MAX,
  MARK_REJECT_LABEL,
  MARK_SAVED_TEXT,
  MARK_WITHDRAW_LABEL,
  markDisplay,
  markScopeLabel,
} from "./mark-text";

const SRC = readFileSync(join(import.meta.dir, "mark-text.ts"), "utf8");
const CLIENT = join(import.meta.dir, "..", "..");
const OTHER_DIRS = [join(CLIENT, "tui", "src"), join(CLIENT, "web", "src")];

test("test_forbidden_words_absent_from_mark_text", () => {
  // The fixed line is the one allowed exception (ADR 0045 D2). Remove it, then search the rest of the file.
  const rest = SRC.replace(MARK_FIXED_LINE, "");
  for (const word of ["authorize", "execute", "apply", "send", "deploy"]) {
    expect(new RegExp(`\\b${word}\\b`, "i").test(rest)).toBe(false);
  }
  expect(/approved for action/i.test(rest)).toBe(false);
});

test("test_fixed_line_exact", () => {
  expect(MARK_FIXED_LINE).toBe("A mark is a note on this laptop. It runs nothing and sends nothing.");
  expect(SRC).toContain(`"${MARK_FIXED_LINE}"`);
});

test("test_labels_exact", () => {
  expect(MARK_APPROVE_LABEL).toBe("Mark approved");
  expect(MARK_REJECT_LABEL).toBe("Mark rejected");
  expect(MARK_WITHDRAW_LABEL).toBe("Withdraw mark");
  expect(MARK_DIALOG_TITLE).toBe("Owner mark");
  expect(MARK_NO_LABEL).toBe("No");
  expect(MARK_NOTE_LABEL).toBe("Note (optional, 200 characters at most)");
  expect(MARK_NOTE_MAX).toBe(200);
  expect(MARK_IGNORED_TEXT).toBe("Marks ignored: the decision log is not usable. Move the file and restart.");
  expect(MARK_CHANGED_TEXT).toBe("changed since the mark");
  expect(MARK_SAVED_TEXT).toBe("Mark saved.");
  expect(MARK_FALLBACK_TEXT).toBe("The mark was not saved.");
  expect(markDisplay("approved")).toBe("Owner mark: approved (record only)");
  expect(markDisplay("rejected")).toBe("Owner mark: rejected (record only)");
  expect(markScopeLabel("cerberus")).toBe("scope: cerberus");
  expect(markScopeLabel("generic")).toBe("scope: generic (local only)");
});

test("test_every_error_code_has_text", () => {
  const markCodes = ["item_unknown", "item_changed", "note_refused", "marks_busy", "log_unusable", "log_full", "rate_limited"];
  expect(Object.keys(MARK_ERROR_TEXT).sort()).toEqual([...markCodes].sort());
  for (const code of markCodes) {
    expect(ERROR_CODES as readonly string[]).toContain(code);
    expect(MARK_ERROR_TEXT[code as keyof typeof MARK_ERROR_TEXT].length).toBeGreaterThan(0);
  }
  expect(MARK_ERROR_TEXT.item_unknown).toBe("That item is not in the list.");
  expect(MARK_ERROR_TEXT.item_changed).toBe("The item changed. Reload the list.");
  expect(MARK_ERROR_TEXT.note_refused).toBe("The note is over 200 characters or has control characters.");
  expect(MARK_ERROR_TEXT.rate_limited).toBe("Too many marks. Wait a minute.");
});

test("test_no_other_client_file_defines_mark_strings", () => {
  // The terminal and the web client take every mark string from mark-text.ts (ADR 0045 D2).
  const banned = ["Mark approved", "Mark rejected", "record only", "It runs nothing"];
  for (const dir of OTHER_DIRS) {
    for (const name of readdirSync(dir, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
      const text = readFileSync(join(dir, name), "utf8");
      for (const phrase of banned) expect(text.includes(phrase)).toBe(false);
    }
  }
});
