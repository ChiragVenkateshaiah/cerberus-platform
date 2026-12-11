// Test helper: the recorded replay windows, read from the same file the local server loads.
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Rec, Win } from "@/lib/replay";

const FILE = path.resolve(import.meta.dirname, "../../../../observability/showcase/explorer.json");
const doc = JSON.parse(readFileSync(FILE, "utf8")) as {
  labels: Record<string, string>;
  generated_from: { path: string; sha: string }[];
  runs: Rec[];
  detail: Record<string, unknown>;
  replay: { windows: Win[]; source_label: string };
};

export const WINDOWS: Win[] = doc.replay.windows;
export const RUNS: Rec[] = doc.runs;
export const GENERATED_FROM = doc.generated_from;
export const DETAIL = doc.detail;
export const LABELS = doc.labels;
export const SOURCE_LABEL = doc.replay.source_label;

export function win(id: string): Win {
  const found = WINDOWS.find((w) => w.id === id);
  if (!found) throw new Error(`no window ${id}`);
  return structuredClone(found);
}

/** The /api/runs body for a list of windows (summaries, as the server sends them). */
export function runsBody(windows: Win[] = WINDOWS, runs: Rec[] = RUNS) {
  return {
    ok: true,
    generated_from: GENERATED_FROM,
    labels: LABELS,
    runs,
    replay: {
      label: "synthetic",
      persona_label: "(fictional)",
      source_label: SOURCE_LABEL,
      windows: windows.map(({ id, from, to, truth, status }) => ({ id, from, to, truth, status })),
    },
  };
}

/** A fetch stub that serves /api/runs and /api/replay/<id> from the given windows. */
export function fakeFetch(windows: Win[] = WINDOWS, runs: Rec[] = RUNS, detail: Record<string, unknown> = DETAIL) {
  return (input: RequestInfo | URL) => {
    const url = String(input);
    const reply = (body: unknown, status = 200) =>
      Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) } as Response);
    if (url === "/api/runs") return reply(runsBody(windows, runs));
    const r = /^\/api\/runs\/(.+)$/.exec(url);
    if (r) {
      const key = decodeURIComponent(r[1]);
      return key in detail ? reply({ ok: true, id: key, detail: detail[key] }) : reply({ ok: false }, 404);
    }
    const m = /^\/api\/replay\/(.+)$/.exec(url);
    const found = m ? windows.find((w) => w.id === decodeURIComponent(m[1])) : undefined;
    return found ? reply({ ok: true, window: found }) : reply({ ok: false }, 404);
  };
}
