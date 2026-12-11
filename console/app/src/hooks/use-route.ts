import { useSyncExternalStore } from "react";

import { ID_RE } from "@/lib/replay";

// The route is the hash: "#/replay" is the hero, "#/replay/<id>" is one window. Any other hash
// reads as no window. The id passes ID_RE here and must name a window in the loaded list before
// the app asks the server for it. The only writer of the hash is goReplay.
const ROUTE_RE = /^#\/replay\/([A-Za-z0-9._-]{1,64})$/;

export function parseRoute(hash: string): string | null {
  const m = ROUTE_RE.exec(hash);
  return m && ID_RE.test(m[1]) ? m[1] : null;
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function useWindowId(): string | null {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  return parseRoute(hash);
}

/** id null clears the selection. The caller passes an id from the loaded window list only. */
export function goReplay(id: string | null) {
  window.location.hash = id !== null && ID_RE.test(id) ? `#/replay/${id}` : "#/replay";
}
