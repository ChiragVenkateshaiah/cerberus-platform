import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrast } from "@/lib/contrast";

// The tokens are read from src/index.css, the one source of truth, so a changed colour is
// tested without anyone editing this file.
const css = readFileSync(path.resolve(import.meta.dirname, "..", "index.css"), "utf8");

function vars(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]] = m[2].toLowerCase();
  return out;
}

function blockAfter(marker: string): string {
  const start = css.indexOf(marker);
  if (start < 0) throw new Error(`block not found: ${marker}`);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error("unbalanced block");
}

const LIGHT = vars(blockAfter(":root {"));
const DARK = vars(blockAfter(':root[data-theme="dark"]'));
const DARK_SYSTEM = vars(blockAfter(':root:not([data-theme="light"])'));

// [foreground, background, minimum ratio, what]. 4.5 is AA for text; 3 is AA for UI parts and
// large text (WCAG 1.4.11 and 1.4.3).
const PAIRS: [string, string, number, string][] = [
  ["--foreground", "--background", 4.5, "body text"],
  ["--card-foreground", "--card", 4.5, "card text"],
  ["--foreground", "--secondary", 4.5, "text on a secondary fill"],
  ["--secondary-foreground", "--secondary", 4.5, "secondary text"],
  ["--muted-foreground", "--background", 4.5, "muted text on the page"],
  ["--muted-foreground", "--card", 4.5, "muted text on a card"],
  ["--muted-foreground", "--secondary", 4.5, "muted text on a secondary fill"],
  ["--muted-foreground", "--accent", 4.5, "muted text on a selected card"],
  ["--primary-foreground", "--primary", 4.5, "primary button text"],
  ["--accent-foreground", "--accent", 4.5, "accent chip text"],
  ["--success-foreground", "--success", 4.5, "ok badge"],
  ["--warning-foreground", "--warning", 4.5, "warn badge"],
  ["--destructive-foreground", "--destructive-bg", 4.5, "bad badge"],
  ["--destructive", "--background", 4.5, "error text on the page"],
  ["--destructive", "--card", 4.5, "error text on a card"],
  ["--hit-foreground", "--hit", 4.5, "cited cell"],
  ["--foreground", "--hit", 4.5, "text in a cited row"],
  ["--background", "--destructive", 4.5, "destructive button text"],
  ["--primary", "--background", 3, "accent as a UI part on the page"],
  ["--primary", "--card", 3, "accent as a UI part on a card"],
  ["--ring", "--background", 3, "focus ring on the page"],
  ["--ring", "--card", 3, "focus ring on a card"],
  ["--ring", "--secondary", 3, "focus ring on a secondary fill"],
  ["--border-strong", "--background", 3, "control border on the page"],
  ["--border-strong", "--card", 3, "control border on a card"],
  ["--chart-bar", "--chart-track", 3, "chart bar against its track"],
  ["--chart-bar", "--card", 3, "chart bar on a card"],
];

describe.each([
  ["light", LIGHT],
  ["dark", DARK],
] as const)("%s theme tokens", (_name, tokens) => {
  it.each(PAIRS)("%s on %s is at least %s:1 (%s)", (fg, bg, min) => {
    expect(tokens[fg], `${fg} is defined`).toBeDefined();
    expect(tokens[bg], `${bg} is defined`).toBeDefined();
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(min);
  });
});

describe("theme blocks", () => {
  it("the OS-preference dark block equals the explicit dark block", () => {
    expect(DARK_SYSTEM).toEqual(DARK);
  });
  it("light and dark define the same tokens", () => {
    expect(Object.keys(DARK).sort()).toEqual(Object.keys(LIGHT).sort());
  });
});

describe("contrast()", () => {
  it("matches the known extremes", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });
});
