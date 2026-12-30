// The colours of the terminal screen. One place, so every screen file uses the same values. The theme is one
// of the built-in names (client-core THEMES, card 21.20e). applyTheme sets the values once, at start-up, before
// the screen renders. A colour never comes from the settings file.
import { DEFAULT_THEME, TOKENS, type ThemeName } from "console-client-core";

interface Palette {
  BG: string;
  SURFACE: string;
  TEXT: string;
  DIM: string;
  ACCENT: string;
  OK: string;
  ERROR: string;
  WARN: string;
}

// The background (bg) and the surface are painted by the screen (finding F-8): the root box fills every cell with BG,
// and the layers and the sidebar fill with SURFACE. The six text colours come from the design tokens (client-core
// design-tokens.ts, ADR 0050 D3): text, muted, accent, ok, error and warn. dark is the look the screen had before card
// 21.20e, except muted (slice 21.22f, T5: now AA). light is the same roles on a white background.
function paletteOf(name: ThemeName): Palette {
  const tokens = TOKENS[name];
  return {
    BG: tokens.bg,
    SURFACE: tokens.surface,
    TEXT: tokens.text,
    DIM: tokens.muted,
    ACCENT: tokens.accent,
    OK: tokens.ok,
    ERROR: tokens.error,
    WARN: tokens.warn,
  };
}

const PALETTES: Record<ThemeName, Palette> = { dark: paletteOf("dark"), light: paletteOf("light") };

// Live bindings: the screen files read these names when they render, so applyTheme changes what they show.
export let BG = PALETTES[DEFAULT_THEME].BG;
export let SURFACE = PALETTES[DEFAULT_THEME].SURFACE;
export let TEXT = PALETTES[DEFAULT_THEME].TEXT;
export let DIM = PALETTES[DEFAULT_THEME].DIM;
export let ACCENT = PALETTES[DEFAULT_THEME].ACCENT;
export let OK = PALETTES[DEFAULT_THEME].OK;
export let ERROR = PALETTES[DEFAULT_THEME].ERROR;
export let WARN = PALETTES[DEFAULT_THEME].WARN;

/** Set the colours of one built-in theme. Call it once, before the first render. */
export function applyTheme(name: ThemeName): void {
  const palette = PALETTES[name];
  BG = palette.BG;
  SURFACE = palette.SURFACE;
  TEXT = palette.TEXT;
  DIM = palette.DIM;
  ACCENT = palette.ACCENT;
  OK = palette.OK;
  ERROR = palette.ERROR;
  WARN = palette.WARN;
}
