// The design tokens (ADR 0050 D3 and D4, slice 21.22b T1): WCAG contrast of every text pair, the ASCII glyphs, the
// terminal palette, the no-UI-import rule and hostile input to the pure functions.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { AA_LARGE, AA_NORMAL, GLYPHS, PADDING_STEPS_PX, ROW_PX, ROLES, TOKENS, TYPE_SCALE_PX, contrastRatio, luminance, meetsAA } from "./design-tokens";

// The exact ratios, computed from the WCAG formula and rounded to two decimals.
const EXACT: Record<string, Record<string, number>> = {
  dark: { "text/bg": 15.52, "text/surface": 13.97, "muted/bg": 5.12, "muted/surface": 4.61, "accent/bg": 7.56, "accent/surface": 6.8, "error/bg": 6.95, "error/surface": 6.25, "ok/bg": 11.03, "ok/surface": 9.93, "warn/bg": 11.51, "warn/surface": 10.36, "focus/bg": 7.56, "focus/surface": 6.8 },
  light: { "text/bg": 17.74, "text/surface": 16.12, "muted/bg": 7.56, "muted/surface": 6.87, "accent/bg": 6.7, "accent/surface": 6.09, "error/bg": 6.47, "error/surface": 5.88, "ok/bg": 5.02, "ok/surface": 4.56, "warn/bg": 5.02, "warn/surface": 4.56, "focus/bg": 6.7, "focus/surface": 6.09 },
};

const TEXT_ROLES = ["text", "muted", "accent", "error", "ok", "warn"] as const;

test("every text role, the muted role included, reaches WCAG AA (4.5 to 1) on bg and on surface, in dark and light", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const role of TEXT_ROLES) {
      for (const background of ["bg", "surface"] as const) {
        expect({ theme, pair: `${role}/${background}`, pass: meetsAA(TOKENS[theme][role], TOKENS[theme][background]) }).toEqual({ theme, pair: `${role}/${background}`, pass: true });
      }
    }
  }
});

test("the muted role reaches AA (4.5 to 1) on bg and on surface, in dark and light, and stays dimmer than text", () => {
  for (const theme of ["dark", "light"] as const) {
    expect(meetsAA(TOKENS[theme].muted, TOKENS[theme].bg)).toBe(true);
    expect(meetsAA(TOKENS[theme].muted, TOKENS[theme].surface)).toBe(true);
    // Muted must stay visibly secondary: its ratio on bg is lower than the ratio of text on bg.
    expect(contrastRatio(TOKENS[theme].muted, TOKENS[theme].bg)).toBeLessThan(contrastRatio(TOKENS[theme].text, TOKENS[theme].bg));
  }
});

test("the exact contrast ratios of each text pair match the table", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const [pair, expected] of Object.entries(EXACT[theme])) {
      const [role, background] = pair.split("/") as [keyof typeof TOKENS.dark, "bg" | "surface"];
      const ratio = Math.round(contrastRatio(TOKENS[theme][role], TOKENS[theme][background]) * 100) / 100;
      expect({ theme, pair, ratio }).toEqual({ theme, pair, ratio: expected });
    }
  }
});

test("the focus ring and the large-text threshold pass 3 to 1 on bg and surface", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const background of ["bg", "surface"] as const) {
      expect(meetsAA(TOKENS[theme].focus, TOKENS[theme][background], true)).toBe(true);
    }
  }
  expect(AA_NORMAL).toBe(4.5);
  expect(AA_LARGE).toBe(3);
});

test("the terminal's four colours are pinned (dark and light)", () => {
  // Deliberate change, slice 21.22f (T5, 2026-12-30): the dark muted was #6b7280 (3.98 to 1 on bg, 3.58 to 1 on
  // surface, below AA). It is now #7e8491 (5.12 to 1 on bg, 4.61 to 1 on surface). The other values did not change.
  expect([TOKENS.dark.text, TOKENS.dark.muted, TOKENS.dark.accent, TOKENS.dark.error]).toEqual(["#e5e7eb", "#7e8491", "#60a5fa", "#f87171"]);
  expect([TOKENS.light.text, TOKENS.light.muted, TOKENS.light.accent, TOKENS.light.error]).toEqual(["#111827", "#4b5563", "#1d4ed8", "#b91c1c"]);
});

test("every role of both themes is a six-digit hex string, and both themes have every role", () => {
  for (const theme of ["dark", "light"] as const) {
    expect(Object.keys(TOKENS[theme]).sort()).toEqual([...ROLES].sort());
    for (const role of ROLES) expect(TOKENS[theme][role]).toMatch(/^#[0-9a-f]{6}$/);
  }
});

test("every glyph is printable ASCII (0x20 to 0x7e), and the glyphs have the agreed text", () => {
  expect(GLYPHS).toEqual({ running: "[..]", done: "[ok]", failed: "[!!]", cancelled: "[--]", folded: "+", open: "-", focused: ">" });
  for (const glyph of Object.values(GLYPHS)) {
    for (const char of glyph) {
      const code = char.charCodeAt(0);
      expect({ glyph, code: code >= 0x20 && code <= 0x7e }).toEqual({ glyph, code: true });
    }
  }
});

test("the type scale, the row height and the padding steps are the agreed numbers", () => {
  expect([...TYPE_SCALE_PX]).toEqual([12, 13, 14, 16]);
  expect(ROW_PX).toBe(24);
  expect([...PADDING_STEPS_PX]).toEqual([4, 8, 12]);
});

test("the module has no UI, platform or package import (only a type-only relative import is allowed)", () => {
  const text = readFileSync(new URL("./design-tokens.ts", import.meta.url), "utf8");
  const imports = text.match(/^\s*import\b.*$/gm) ?? [];
  for (const line of imports) expect(line).toMatch(/^import type \{[^}]*\} from "\.\/[a-z-]+";$/);
  expect(text).not.toMatch(/solid-js|@solidjs|\bdocument\b|\bwindow\b|\bbun:|\bnode:|\brequire\(/);
  // No re-export from any module and no dynamic import: a bare package name must not slip past the line check.
  expect(text).not.toMatch(/^\s*export\b[^\n]*\bfrom\b/m);
  expect(text).not.toMatch(/\bimport\s*\(/);
});

test("the border roles are recorded as decorative: below 3 to 1 on purpose (WCAG 1.4.11), never the only boundary", () => {
  expect(contrastRatio(TOKENS.dark.border, TOKENS.dark.bg)).toBeLessThan(3);
  expect(contrastRatio(TOKENS.light.border, TOKENS.light.bg)).toBeLessThan(3);
  // Recorded ratios (review of 2026-12-30): dark 1.86 on bg, light 2.54 on bg. Decision of slice T5 (2026-12-30): the
  // border role stays decorative. The terminal draws its pane and dialog borders in ACCENT (console/tui/src/colors.ts),
  // so the border role is not on the terminal screen. The web client may use it only with other separation.
  expect(contrastRatio(TOKENS.dark.border, TOKENS.dark.bg)).toBeCloseTo(1.86, 1);
  expect(contrastRatio(TOKENS.light.border, TOKENS.light.bg)).toBeCloseTo(2.54, 1);
});

// The minimum of each role, on bg and on surface (ADR 0050 D3, look checklist item 8). A null minimum is a decorative
// role: it is below 3 to 1 on purpose, and it is never the only boundary. A colour edit that breaks a minimum fails here.
const MINIMUM: Record<string, number | null> = { text: AA_NORMAL, muted: AA_NORMAL, accent: AA_NORMAL, ok: AA_NORMAL, warn: AA_NORMAL, error: AA_NORMAL, focus: AA_NORMAL, border: null };

test("the contrast table: every role of both themes meets its documented minimum on bg and on surface", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const role of ROLES) {
      if (role === "bg" || role === "surface") continue;
      expect(role in MINIMUM).toBe(true);
      for (const background of ["bg", "surface"] as const) {
        const ratio = contrastRatio(TOKENS[theme][role], TOKENS[theme][background]);
        const minimum = MINIMUM[role];
        const row = { theme, pair: `${role}/${background}`, ok: minimum === null ? ratio < AA_LARGE : ratio >= minimum };
        expect(row).toEqual({ theme, pair: `${role}/${background}`, ok: true });
      }
    }
  }
});

test("the luminance and the ratio refuse anything that is not a six-digit hex string", () => {
  const hostile: unknown[] = ["#fff", "#ffffffff", "red", "", " #ffffff", "#ffffff\n", "#zzzzzz", "javascript:alert(1)", 0, null, undefined, {}, ["#ffffff"]];
  for (const value of hostile) {
    expect(() => luminance(value as string)).toThrow(RangeError);
    expect(() => contrastRatio(value as string, "#ffffff")).toThrow(RangeError);
    expect(() => contrastRatio("#000000", value as string)).toThrow(RangeError);
    expect(() => meetsAA(value as string, "#ffffff")).toThrow(RangeError);
  }
});

test("black on white is 21 to 1 and the same colour is 1 to 1", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
});
