import { expect, test } from "bun:test";
import { CSS_BUDGET_BYTES, JS_BUDGET_BYTES, checkBudget, isShipped } from "../scripts/check-bundle-size.mjs";

// ADR 0040 D2. The logic of scripts/check-bundle-size.mjs: which files count, and the budget check on sizes.

const BUDGETS = { js: 1000, css: 100 };

test("tt-allow.js, probe pages and e2e files are not shipped; app JS and CSS are", () => {
  expect(isShipped("tt-allow.js")).toBe(false);
  expect(isShipped("assets/probe-De7cHJCU.js")).toBe(false);
  expect(isShipped("e2e/probe.html")).toBe(false);
  expect(isShipped("e2e/probe-x.js")).toBe(false);
  expect(isShipped("assets/index-DRKtImst.js")).toBe(true);
  expect(isShipped("assets/index-BhdVG8K0.css")).toBe(true);
  expect(isShipped("index.html")).toBe(false);
});

test("sizes at the budget pass, and one byte over fails with the kind named", () => {
  expect(checkBudget([{ file: "a.js", kind: "js", bytes: 1000 }, { file: "a.css", kind: "css", bytes: 100 }], BUDGETS)).toEqual([]);
  const over = checkBudget([{ file: "a.js", kind: "js", bytes: 1001 }, { file: "a.css", kind: "css", bytes: 50 }], BUDGETS);
  expect(over).toHaveLength(1);
  expect(over[0]).toContain("JS gzip");
});

test("the sizes of one kind add up before the check", () => {
  const sizes = [
    { file: "a.js", kind: "js" as const, bytes: 600 },
    { file: "b.js", kind: "js" as const, bytes: 600 },
    { file: "a.css", kind: "css" as const, bytes: 10 },
  ];
  const problems = checkBudget(sizes, BUDGETS);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("JS gzip");
});

test("a build with no JS or no CSS fails", () => {
  expect(checkBudget([{ file: "a.css", kind: "css", bytes: 1 }], BUDGETS)).toEqual(["no JS found in dist"]);
  expect(checkBudget([{ file: "a.js", kind: "js", bytes: 1 }], BUDGETS)).toEqual(["no CSS found in dist"]);
});

test("the shipped budgets are the constants of the script", () => {
  expect(JS_BUDGET_BYTES).toBe(64512);
  expect(CSS_BUDGET_BYTES).toBe(5632);
});
