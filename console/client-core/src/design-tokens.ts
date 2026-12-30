// The design tokens of the console clients (ADR 0050 D3 and D4, slice 21.22b T1). Data and pure functions only:
// no import of any UI, runtime or platform module, and no component. Both clients read this file. The terminal
// (console/tui/src/colors.ts) reads the colour roles. Colour depth: hex, as the terminal already uses hex
// (colors.ts); a 16-colour fallback is not built (ADR 0050, open point, decided 2026-12-30).
import type { ThemeName } from "./console-config";

/** The colour roles. Every text role must pass WCAG AA on bg and on surface (see the design-tokens test). */
export const ROLES = ["bg", "surface", "border", "text", "muted", "accent", "ok", "warn", "error", "focus"] as const;
export type ColourRole = (typeof ROLES)[number];
export type Palette = Readonly<Record<ColourRole, string>>;

/**
 * The colours of each built-in theme, as six-digit hex strings. Slice 21.22f (T5, 2026-12-30) lightened the dark muted
 * role from #6b7280 to #7e8491, so it passes WCAG AA 4.5 to 1 on bg and on surface. The other values are unchanged.
 */
export const TOKENS: Readonly<Record<ThemeName, Palette>> = {
  dark: { bg: "#0b0f14", surface: "#161b22", border: "#374151", text: "#e5e7eb", muted: "#7e8491", accent: "#60a5fa", ok: "#4ade80", warn: "#fbbf24", error: "#f87171", focus: "#60a5fa" },
  light: { bg: "#ffffff", surface: "#f3f4f6", border: "#9ca3af", text: "#111827", muted: "#4b5563", accent: "#1d4ed8", ok: "#15803d", warn: "#b45309", error: "#b91c1c", focus: "#1d4ed8" },
};

/** The ASCII glyphs of the transcript and the tool blocks (ADR 0050 D4). Each is printable ASCII (0x20 to 0x7e). */
export const GLYPHS = { running: "[..]", done: "[ok]", failed: "[!!]", cancelled: "[--]", folded: "+", open: "-", focused: ">" } as const;

/** The type sizes in pixels (ADR 0050 D4). No web fonts. */
export const TYPE_SCALE_PX = [12, 13, 14, 16] as const;

/** The row height in pixels, and the padding steps in pixels (ADR 0050 D4). A terminal row is one cell. */
export const ROW_PX = 24;
export const PADDING_STEPS_PX = [4, 8, 12] as const;

/** The WCAG AA minimum for normal text and for large text. */
export const AA_NORMAL = 4.5;
export const AA_LARGE = 3;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** The relative luminance of a six-digit hex colour (WCAG 2.x). A value that is not a six-digit hex string throws. */
export function luminance(hex: string): number {
  if (typeof hex !== "string" || !HEX.test(hex)) throw new RangeError("a colour must be a six-digit hex string");
  const channel = (start: number): number => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The WCAG contrast ratio of two hex colours, from 1 to 21. A value that is not a six-digit hex string throws. */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const fg = luminance(fgHex);
  const bg = luminance(bgHex);
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}

/** True when the pair reaches WCAG AA: 4.5 to 1 for normal text, 3 to 1 when large is true. */
export function meetsAA(fgHex: string, bgHex: string, large = false): boolean {
  return contrastRatio(fgHex, bgHex) >= (large ? AA_LARGE : AA_NORMAL);
}
