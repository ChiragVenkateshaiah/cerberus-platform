import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot } from "solid-js";

import { ID_RE } from "./lib/replay";
import { createRoute, hashFor, parseRoute, type Route } from "./route";

const DEFAULT: Route = { screen: "replay", id: null };
const HOSTILE_IDS: string[] = JSON.parse(readFileSync(join(import.meta.dir, "test", "hostile.json"), "utf8"));
// The only hashes this module may write: a fixed route, or a route with an id that passes ID_RE.
const WRITTEN = /^#\/(replay|runs)(\/[A-Za-z0-9._-]{1,64})?$|^#\/(security|investigator)$/;

describe("parseRoute", () => {
  it("reads the fixed routes", () => {
    expect(parseRoute("#/replay")).toEqual(DEFAULT);
    expect(parseRoute("#/replay/w01")).toEqual({ screen: "replay", id: "w01" });
    expect(parseRoute("#/runs")).toEqual({ screen: "runs", id: null });
    expect(parseRoute("#/runs/exercise-20261007T145442Z")).toEqual({
      screen: "runs",
      id: "exercise-20261007T145442Z",
    });
    expect(parseRoute("#/security")).toEqual({ screen: "security", id: null });
    expect(parseRoute("#/investigator")).toEqual({ screen: "investigator", id: null });
  });

  it("reads an empty or unknown hash as the default", () => {
    for (const hash of ["", "#", "#/", "replay", "#/nope", "#/Security", "#/security/x", "#/investigator/x"]) {
      expect(parseRoute(hash)).toEqual(DEFAULT);
    }
  });

  it("reads a route with extra segments or a trailing slash as the default", () => {
    for (const hash of [
      "#/replay/w01/x",
      "#/runs/a/b",
      "#/runs/<script>alert(1)</script>",
      "#/runs/",
      "#/replay/",
      "#/security?x=1",
      "#/runs/w01\n",
    ]) {
      expect(parseRoute(hash)).toEqual(DEFAULT);
    }
  });

  it("keeps the screen for a hostile id, with no id and invalid set", () => {
    const hostile = [
      "#/replay/<img src=x onerror=alert(1)>",
      "#/runs/<script>alert(1)",
      `#/runs/${"a".repeat(65)}`,
      "#/runs/%3Cscript%3E",
      "#/runs/%00",
      "#/runs/a%00b",
      "#/replay/%2e%2e",
      "#/runs/a\u0000",
      "#/runs/‮evil",
      "#/runs/a b",
      "#/runs/x'%20OR%201=1--",
      "#/runs/a%2Fb",
    ];
    for (const hash of hostile) {
      const screen = hash.startsWith("#/replay/") ? "replay" : "runs";
      expect(parseRoute(hash)).toEqual({ screen, id: null, invalid: true });
    }
  });

  it("reads a valid id that the module does not know as a route with that id", () => {
    expect(parseRoute("#/runs/not-a-real-run")).toEqual({ screen: "runs", id: "not-a-real-run" });
    expect(parseRoute("#/replay/zz9")).toEqual({ screen: "replay", id: "zz9" });
  });

  it("accepts an id of exactly 64 characters", () => {
    const id = "a".repeat(64);
    expect(parseRoute(`#/runs/${id}`)).toEqual({ screen: "runs", id });
  });
});

describe("hashFor", () => {
  it("writes a fixed string for a route without an id", () => {
    expect(hashFor({ screen: "replay", id: null })).toBe("#/replay");
    expect(hashFor({ screen: "runs", id: null })).toBe("#/runs");
    expect(hashFor({ screen: "security", id: null })).toBe("#/security");
    expect(hashFor({ screen: "investigator", id: null })).toBe("#/investigator");
  });

  it("writes the id only when it passes ID_RE", () => {
    expect(hashFor({ screen: "runs", id: "w01" })).toBe("#/runs/w01");
    expect(hashFor({ screen: "replay", id: "w01" })).toBe("#/replay/w01");
    expect(hashFor({ screen: "runs", id: "<script>" })).toBe("#/runs");
    expect(hashFor({ screen: "replay", id: "a".repeat(65) })).toBe("#/replay");
    expect(hashFor({ screen: "runs", id: null, invalid: true })).toBe("#/runs");
  });

  it("writes only the allowed shapes for every hostile id", () => {
    for (const id of [...HOSTILE_IDS, "%00", "../x", "a/b"]) {
      for (const screen of ["replay", "runs", "security", "investigator"] as const) {
        expect(hashFor({ screen, id })).toMatch(WRITTEN);
      }
    }
  });

  it("reads back the route it wrote", () => {
    for (const route of [
      { screen: "replay", id: "w03" },
      { screen: "runs", id: "exercise-1" },
      { screen: "security", id: null },
      { screen: "investigator", id: null },
    ] as const) {
      expect(parseRoute(hashFor(route))).toEqual(route);
    }
  });
});

describe("hostile ids from the shared list", () => {
  it("parses every hostile string to a valid id or the default", () => {
    for (const s of HOSTILE_IDS) {
      const route = parseRoute(`#/runs/${s}`);
      if (route.id !== null) expect(ID_RE.test(route.id)).toBe(true);
    }
  });
});

describe("createRoute", () => {
  it("follows the hash and removes its listener when disposed", () => {
    const listeners = new Set<() => void>();
    const fake = {
      location: { hash: "#/runs/w01" },
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    };
    const g = globalThis as { window?: unknown };
    g.window = fake;
    try {
      createRoot((dispose) => {
        const route = createRoute();
        expect(route()).toEqual({ screen: "runs", id: "w01" });
        fake.location.hash = "#/security";
        for (const fn of listeners) fn();
        expect(route()).toEqual({ screen: "security", id: null });
        dispose();
        expect(listeners.size).toBe(0);
      });
    } finally {
      delete g.window;
    }
  });
});
