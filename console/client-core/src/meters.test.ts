import { expect, test } from "bun:test";
import { callMeterText, compactionText, costMeterText, countOf, tokenMeterText } from "./meters";

test("a missing token count shows a dash, never 0", () => {
  expect(tokenMeterText(null, null)).toBe("- of - tokens (estimate)");
  expect(tokenMeterText(undefined, 12000)).toBe("- of 12000 tokens (estimate)");
  expect(tokenMeterText(Number.NaN, 12000)).toBe("- of 12000 tokens (estimate)");
});

test("a known count shows N of L with a text bar and a percent, and no colour", () => {
  expect(tokenMeterText(1200, 12000)).toBe("1200 of 12000 tokens (estimate) [#---------] 10%");
  expect(tokenMeterText(0, 12000)).toBe("0 of 12000 tokens (estimate) [----------] 0%");
  expect(tokenMeterText(6000, 12000)).toBe("6000 of 12000 tokens (estimate) [#####-----] 50%");
});

test("a count over the limit shows 100 percent, not more", () => {
  expect(tokenMeterText(15000, 12000)).toBe("15000 of 12000 tokens (estimate) [##########] 100%");
});

test("the count is a whole number clamped to a safe integer", () => {
  expect(countOf(3.7)).toBe(3);
  expect(countOf(-5)).toBe(0);
  expect(countOf(1e300)).toBe(Number.MAX_SAFE_INTEGER);
  expect(countOf(Number.POSITIVE_INFINITY)).toBeNull();
  expect(countOf("812")).toBeNull();
  expect(countOf(undefined)).toBeNull();
});

test("the model call meter shows the count and the server limit", () => {
  expect(callMeterText(2, 12)).toBe("model calls 2 of 12");
  expect(callMeterText(undefined, 12)).toBe("model calls - of 12");
});

test("the cost meter shows the cost the server sent, or a dash", () => {
  expect(costMeterText("none (fake model)")).toBe("model cost: none (fake model)");
  expect(costMeterText(undefined)).toBe("model cost: -");
  expect(costMeterText("")).toBe("model cost: -");
  // A control character is cut to "?", as every server text is (sanitize.clean).
  expect(costMeterText("\u001bx")).toBe("model cost: ?x");
});

test("the compaction line shows the number of outputs dropped", () => {
  expect(compactionText(2)).toBe("context compacted: 2 older outputs dropped");
  expect(compactionText(Number.POSITIVE_INFINITY)).toBe("context compacted: - older outputs dropped");
});
