// The export download (card 21.20c). bun test has no DOM, so these cases cover the name check, which runs
// before any DOM call, and the pattern that exportName() output must match.
import { expect, test } from "bun:test";
import { exportName } from "console-client-core";
import { download, EXPORT_NAME } from "./download";

test("only an export name is accepted: a path, a title or a hostile name is refused before any DOM call", () => {
  expect(download("../../evil.txt", "x")).toBe(false);
  expect(download("cerberus-export-0123456789abcdef-20261220T143005Z.txt/../x", "x")).toBe(false);
  expect(download("<img src=x onerror=alert(1)>.txt", "x")).toBe(false);
  expect(download("cerberus-export-0123456789ABCDEF-20261220T143005Z.txt", "x")).toBe(false);
});

test("the pattern accepts the names exportName() makes, and no others", () => {
  const name = exportName("0123456789abcdef0123456789abcdef", new Date("2026-12-20T14:30:05Z"));
  expect(name).toBe("cerberus-export-01234567-20261220T143005Z.txt");
  expect(EXPORT_NAME.test(name)).toBe(true);
  expect(EXPORT_NAME.test("cerberus-export-01234567-20261220T143005Z-2.txt")).toBe(false);
});
