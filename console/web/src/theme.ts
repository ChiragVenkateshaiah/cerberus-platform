// The colour theme of the web console (card 21.20e). A theme is one built-in name from client-core THEMES. No CSS
// or colour comes from outside the page. The theme is the data-theme attribute of the root element, which
// styles.css and Tailwind's dark variant read. With no choice, the page follows the system colour scheme.
// The choice lives in memory only: the source scan bans storage APIs, so a reload follows the system again.
import { isThemeName, type ThemeName } from "console-client-core";

/** The media query of the system dark scheme. */
export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

let chosen: ThemeName | null = null;
let systemDark = false;

/** The theme to show: the choice when there is one, else the system scheme. */
export function resolveTheme(choice: ThemeName | null, prefersDark: boolean): ThemeName {
  return choice ?? (prefersDark ? "dark" : "light");
}

/** The theme named by a /theme argument, or null when the argument is not a built-in name. The text is not shown back. */
export function themeArgument(arg: string): ThemeName | null {
  return isThemeName(arg) ? arg : null;
}

function paint(): void {
  document.documentElement.dataset.theme = resolveTheme(chosen, systemDark);
}

/** Show the named theme on this page. Only /theme calls this. */
export function setTheme(name: ThemeName): void {
  chosen = name;
  paint();
}

/** Start the theme: the system scheme now, and again when the system scheme changes while no choice is set. */
export function startTheme(): void {
  if (typeof window.matchMedia !== "function") {
    paint();
    return;
  }
  const media = window.matchMedia(SYSTEM_DARK_QUERY);
  systemDark = media.matches;
  paint();
  media.addEventListener("change", (event) => {
    systemDark = event.matches;
    paint();
  });
}
