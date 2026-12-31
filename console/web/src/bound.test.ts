// boundText cleans server text through clean() before it cuts it (ADR 0024 Amendment 1, S3).
import { expect, test } from "bun:test";
import { boundText } from "./bound";

test("boundText masks a bare 12-digit run through clean()", () => {
  expect(boundText("account 123456789012 here")).toBe("account <ACCOUNT_ID> here");
});

test("boundText keeps 11 and 13 digits, and hides digits inside an ARN", () => {
  expect(boundText("id 12345678901 here")).toBe("id 12345678901 here");
  expect(boundText("ms 1234567890123 here")).toBe("ms 1234567890123 here");
  expect(boundText("arn:aws:iam::123456789012:role/x")).toBe("arn:aws:iam::<ACCOUNT_ID>:role/x");
});

test("boundText masks a bare 12-digit run before the line limit cuts it", () => {
  expect(boundText("123456789012\nsecond\nthird", 1)).toBe("<ACCOUNT_ID>...");
});

test("boundText keeps a split run as digits (a known limit, R2)", () => {
  expect(boundText("123456\n789012")).toBe("123456\n789012");
});
