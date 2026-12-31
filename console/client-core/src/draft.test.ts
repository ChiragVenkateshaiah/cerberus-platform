// The draft file name (ADR 0047 D3): one pattern decides, and every other text is refused.
import { expect, test } from "bun:test";
import { DRAFT_EXTENSION, DRAFT_MAX_BYTES, parseDraftName } from "./draft";
import { MAX_MESSAGE_BYTES } from "./api";

test("a lower-case name with letters, digits and dashes is a draft name", () => {
  for (const name of ["a", "0", "notes", "my-draft-2", "a".repeat(40), "9-x"]) {
    expect(parseDraftName(name)).toBe(name);
  }
});

test("a draft name with a 12-digit run is a draft name when the argument is not cleaned first", () => {
  // The terminal and web clients pass the raw argument to the draft reader (rawSlashArgument). A cleaned name
  // would read "<ACCOUNT_ID>" and be refused.
  expect(parseDraftName("draft-123456789012")).toBe("draft-123456789012");
  expect(parseDraftName("draft-<ACCOUNT_ID>")).toBeNull();
});

test("the name is typed without the extension, and the extension is .txt", () => {
  expect(DRAFT_EXTENSION).toBe(".txt");
  expect(parseDraftName("notes.txt")).toBeNull();
  expect(parseDraftName("notes")).toBe("notes");
});

test("empty, upper case, a path, a dot, a leading dash and a space are refused", () => {
  const bad = ["", "Notes", "NOTES", "a/b", "a\\b", "../x", "..", ".", "-notes", "my notes", " notes", "notes ", "a.b", "~notes", "/notes"];
  for (const text of bad) expect(parseDraftName(text)).toBeNull();
});

test("41 characters are refused, 40 are accepted", () => {
  expect(parseDraftName("a".repeat(40))).not.toBeNull();
  expect(parseDraftName("a".repeat(41))).toBeNull();
});

test("unicode lookalikes, a NUL, a tab and a newline are refused", () => {
  const bad = ["nпtes", "ｎotes", "notes\u0000", "no\tte", "notes\n", "été", "no​te"];
  for (const text of bad) expect(parseDraftName(text)).toBeNull();
});

test("the draft limit is the message limit", () => {
  expect(DRAFT_MAX_BYTES).toBe(MAX_MESSAGE_BYTES);
  expect(DRAFT_MAX_BYTES).toBe(4096);
});
