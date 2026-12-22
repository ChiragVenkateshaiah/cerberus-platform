// The screen route of the console, kept in the hash. The routes are "#/replay" (the default),
// "#/replay/<id>", "#/runs", "#/runs/<id>", "#/security" and "#/investigator". Any other hash reads as
// the default. An id must pass ID_RE, the same rule as the recorded data. An id that fails ID_RE keeps
// its screen with no id, and `invalid` is set so the screen can show a notice. An id that passes ID_RE
// but is not in the loaded list is the screen's check, as in the React app. This file is the only one
// that reads or writes the hash. It writes a fixed string or an id that passed ID_RE, and nothing else.
import { type Accessor, createSignal, onCleanup } from "solid-js";

import { ID_RE } from "./lib/replay";

export type Screen = "replay" | "runs" | "security" | "investigator";
/** `invalid` is set only when the hash named an id that fails ID_RE. The id is then null. */
export type Route = { screen: Screen; id: string | null; invalid?: true };

// The id part is any one segment. ID_RE decides whether it is a valid id, so a bad id keeps the screen.
const SCREEN_RE = /^#\/(replay|runs)(?:\/([^/\r\n]+))?$/;
const FIXED = new Map<string, Screen>([
  ["#/security", "security"],
  ["#/investigator", "investigator"],
]);

function fallback(): Route {
  return { screen: "replay", id: null };
}

/**
 * Reads a hash. An unknown hash, or extra segments, reads as the default route. An id that fails ID_RE
 * keeps the screen of the hash, with no id and `invalid` set.
 */
export function parseRoute(hash: string): Route {
  const fixed = FIXED.get(hash);
  if (fixed !== undefined) return { screen: fixed, id: null };
  const m = SCREEN_RE.exec(hash);
  if (!m) return fallback();
  const screen: Screen = m[1] === "runs" ? "runs" : "replay";
  const raw = m[2];
  if (raw === undefined) return { screen, id: null };
  if (!ID_RE.test(raw)) return { screen, id: null, invalid: true };
  return { screen, id: raw };
}

/** The hash for a route. Only fixed strings and ids that pass ID_RE come out of this function. */
export function hashFor(route: Route): string {
  if (route.screen === "security") return "#/security";
  if (route.screen === "investigator") return "#/investigator";
  const base = route.screen === "runs" ? "#/runs" : "#/replay";
  return route.id !== null && ID_RE.test(route.id) ? `${base}/${route.id}` : base;
}

/**
 * The current route as a signal. The hashchange listener is removed when the owner is disposed.
 * Call it under a Solid root or component, so that the cleanup has an owner.
 */
export function createRoute(): Accessor<Route> {
  const [route, setRoute] = createSignal<Route>(parseRoute(window.location.hash));
  const update = () => setRoute(parseRoute(window.location.hash));
  window.addEventListener("hashchange", update);
  onCleanup(() => window.removeEventListener("hashchange", update));
  return route;
}

/** Moves to a route. The signal from createRoute follows through the hashchange event. */
export function goTo(route: Route): void {
  window.location.hash = hashFor(route);
}
