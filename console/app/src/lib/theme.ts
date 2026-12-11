// Theme preference: "light", "dark" or "system" (follow the operating system). The choice is
// kept in localStorage; every access sits in try/catch, and a memory copy is the fallback when
// storage is blocked (private window, site data off). "system" sets no attribute: the CSS media
// query in index.css then follows prefers-color-scheme with no script at all.
export const THEME_KEY = "cerberus-console-theme";
export const PREFS = ["light", "dark", "system"] as const;
export type ThemePref = (typeof PREFS)[number];
export const DEFAULT_PREF: ThemePref = "system";

let memory: ThemePref | null = null;

export function parsePref(value: unknown): ThemePref | null {
  return PREFS.find((p) => p === value) ?? null;
}

/** The stored choice, or the memory copy, or "system". Never throws. */
export function readPref(): ThemePref {
  try {
    const stored = parsePref(window.localStorage.getItem(THEME_KEY));
    if (stored) return stored;
  } catch {
    // storage blocked: use the memory copy
  }
  return memory ?? DEFAULT_PREF;
}

/** Remember the choice: storage when it works, always the memory copy. Never throws. */
export function writePref(pref: ThemePref): void {
  memory = pref;
  try {
    window.localStorage.setItem(THEME_KEY, pref);
  } catch {
    // storage blocked: the memory copy holds the choice for this page
  }
}

/** Put the choice on <html>: data-theme="light" or "dark", or no attribute for "system". */
export function applyPref(pref: ThemePref, root: HTMLElement = document.documentElement): void {
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
}

/** The theme that is on screen now. */
export function resolvedTheme(pref: ThemePref, prefersDark: boolean): "light" | "dark" {
  return pref === "system" ? (prefersDark ? "dark" : "light") : pref;
}

/** Test helper: forget the memory copy. */
export function resetMemory(): void {
  memory = null;
}
