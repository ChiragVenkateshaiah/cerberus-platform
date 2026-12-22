// The colours of the terminal screen. One place, so every screen file uses the same values. The theme is one
// of the built-in names (client-core THEMES, card 21.20e). applyTheme sets the values once, at start-up, before
// the screen renders. A colour never comes from the settings file.
import { DEFAULT_THEME, type ThemeName } from "console-client-core";

interface Palette {
  TEXT: string;
  DIM: string;
  ACCENT: string;
  ERROR: string;
}

// dark is the look the screen had before card 21.20e. light is the same roles on a white background.
const PALETTES: Record<ThemeName, Palette> = {
  dark: { TEXT: "#e5e7eb", DIM: "#6b7280", ACCENT: "#60a5fa", ERROR: "#f87171" },
  light: { TEXT: "#111827", DIM: "#4b5563", ACCENT: "#1d4ed8", ERROR: "#b91c1c" },
};

// Live bindings: the screen files read these names when they render, so applyTheme changes what they show.
export let TEXT = PALETTES[DEFAULT_THEME].TEXT;
export let DIM = PALETTES[DEFAULT_THEME].DIM;
export let ACCENT = PALETTES[DEFAULT_THEME].ACCENT;
export let ERROR = PALETTES[DEFAULT_THEME].ERROR;

/** Set the colours of one built-in theme. Call it once, before the first render. */
export function applyTheme(name: ThemeName): void {
  const palette = PALETTES[name];
  TEXT = palette.TEXT;
  DIM = palette.DIM;
  ACCENT = palette.ACCENT;
  ERROR = palette.ERROR;
}
