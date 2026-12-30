import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CSS_BUDGET_BYTES, ENTRY_BUDGET_BYTES, JS_BUDGET_BYTES, checkBudget, collectSizes, findEntry, isShipped } from "../scripts/check-bundle-size.mjs";

// ADR 0040 D2. The logic of scripts/check-bundle-size.mjs: which files count, and the budget check on sizes.

const BUDGETS = { js: 1000, css: 100 };
const TWO = { js: 1000, css: 100, entry: 600 };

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
  expect(over[0]).toContain("JS total gzip");
});

test("the sizes of one kind add up before the check", () => {
  const sizes = [
    { file: "a.js", kind: "js" as const, bytes: 600 },
    { file: "b.js", kind: "js" as const, bytes: 600 },
    { file: "a.css", kind: "css" as const, bytes: 10 },
  ];
  const problems = checkBudget(sizes, BUDGETS);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("JS total gzip");
});

test("a build with no JS or no CSS fails", () => {
  expect(checkBudget([{ file: "a.css", kind: "css", bytes: 1 }], BUDGETS)).toEqual(["no JS found in dist"]);
  expect(checkBudget([{ file: "a.js", kind: "js", bytes: 1 }], BUDGETS)).toEqual(["no CSS found in dist"]);
});

test("the shipped budgets are the constants of the script", () => {
  expect(JS_BUDGET_BYTES).toBe(102400);
  expect(ENTRY_BUDGET_BYTES).toBe(94208);
  expect(CSS_BUDGET_BYTES).toBe(6656);
});

const CSS = { file: "assets/a.css", kind: "css" as const, bytes: 10 };

test("an entry over its budget fails with the entry named, even when the total fits", () => {
  const sizes = [{ file: "assets/index.js", kind: "js" as const, bytes: 601 }, CSS];
  const problems = checkBudget(sizes, TWO, "assets/index.js");
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("JS entry gzip");
});

test("a total over budget fails with the total named, even when the entry fits", () => {
  const sizes = [
    { file: "assets/index.js", kind: "js" as const, bytes: 500 },
    { file: "assets/replay-screen.js", kind: "js" as const, bytes: 501 },
    CSS,
  ];
  const problems = checkBudget(sizes, TWO, "assets/index.js");
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("JS total gzip");
});

test("entry and total under budget pass", () => {
  const sizes = [
    { file: "assets/index.js", kind: "js" as const, bytes: 600 },
    { file: "assets/replay-screen.js", kind: "js" as const, bytes: 400 },
    CSS,
  ];
  expect(checkBudget(sizes, TWO, "assets/index.js")).toEqual([]);
});

test("a missing entry is a failure, not a skip", () => {
  const sizes = [{ file: "assets/index.js", kind: "js" as const, bytes: 1 }, CSS];
  expect(checkBudget(sizes, TWO, null)[0]).toContain("entry chunk not found");
  expect(checkBudget(sizes, TWO, "assets/other.js")[0]).toContain("entry chunk not found");
});

function tempDist(index: string | null, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "cerberus-bundle-"));
  if (index !== null) writeFileSync(join(dir, "index.html"), index);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

test("the entry search ignores a commented script and accepts single quotes and src before type", () => {
  const dir = tempDist(
    `<head><!-- <script type="module" src="/assets/old.js"></script> --><script src='/assets/index-Q.js' type='module'></script></head>`,
    { "assets/index-Q.js": "y", "assets/old.js": "z" },
  );
  try {
    expect(findEntry(dir)).toBe("assets/index-Q.js");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the entry is found from index.html and tt-allow.js is skipped", () => {
  const dir = tempDist(
    '<head><script type="module" src="/tt-allow.js"></script><script type="module" crossorigin src="/assets/index-AbC.js"></script></head>',
    { "tt-allow.js": "x", "assets/index-AbC.js": "y", "assets/replay-screen-Z.js": "z" },
  );
  try {
    expect(findEntry(dir)).toBe("assets/index-AbC.js");
    const sizes = collectSizes(dir);
    expect(sizes.map((s: { file: string }) => s.file)).toEqual(["assets/index-AbC.js", "assets/replay-screen-Z.js"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing index.html, no script tag or no module script gives no entry", () => {
  for (const index of [null, "<html></html>", '<script src="/assets/a.js"></script>', '<script type="module">inline()</script>']) {
    const dir = tempDist(index, { "assets/a.js": "y" });
    try {
      expect(findEntry(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("a script that leaves dist or is a full URL is not an entry", () => {
  for (const src of ["../x.js", "https://example.com/a.js"]) {
    const dir = tempDist(`<script type="module" src="${src}"></script>`);
    try {
      expect(findEntry(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
