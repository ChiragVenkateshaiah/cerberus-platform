import { useSyncExternalStore } from "react";

import { ID_RE } from "@/lib/replay";

// The route is the hash. "#/replay" is the replay hero, "#/replay/<id>" is one window,
// "#/runs" is the run explorer, "#/runs/<id>" is one run or window in it and "#/security" is
// the security checks. Any other hash
// reads as the replay with no window. An id passes ID_RE here and must name an item in the
// loaded list before the app asks the server for it. The only writers of the hash are
// goReplay, goRuns and goScreen.
const ROUTE_RE = /^#\/replay\/([A-Za-z0-9._-]{1,64})$/;
const RUNS_RE = /^#\/runs(?:\/([A-Za-z0-9._-]{1,64}))?$/;
const SECURITY_RE = /^#\/security$/;

export type Screen = "replay" | "runs" | "security";

export function parseRoute(hash: string): string | null {
  const m = ROUTE_RE.exec(hash);
  return m && ID_RE.test(m[1]) ? m[1] : null;
}

export function parseScreen(hash: string): Screen {
  if (SECURITY_RE.test(hash)) return "security";
  return RUNS_RE.test(hash) ? "runs" : "replay";
}

export function parseRunId(hash: string): string | null {
  const m = RUNS_RE.exec(hash);
  return m && m[1] !== undefined && ID_RE.test(m[1]) ? m[1] : null;
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

function useHash(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
}

export function useWindowId(): string | null {
  return parseRoute(useHash());
}

export function useScreen(): Screen {
  return parseScreen(useHash());
}

export function useRunId(): string | null {
  return parseRunId(useHash());
}

/** id null clears the selection. The caller passes an id from the loaded window list only. */
export function goReplay(id: string | null) {
  window.location.hash = id !== null && ID_RE.test(id) ? `#/replay/${id}` : "#/replay";
}

/** id null clears the selection. The caller passes an id from the loaded run list only. */
export function goRuns(id: string | null) {
  window.location.hash = id !== null && ID_RE.test(id) ? `#/runs/${id}` : "#/runs";
}

export function goScreen(screen: Screen) {
  window.location.hash = screen === "runs" ? "#/runs" : screen === "security" ? "#/security" : "#/replay";
}
