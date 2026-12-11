// The read-only endpoints of the local server (console/cerberus_app/server.py).
// Bodies are checked for their shape before use; any other shape is one fixed failure.
import { useQuery } from "@tanstack/react-query";

import { ID_RE, isObject, type Rec, type Win } from "@/lib/replay";

export const LABELS = { replay: "synthetic", persona: "(fictional)" } as const;
export const LOAD_FAILED = "The recorded data did not load.";

export type Runs = { windows: Win[]; sourceLabel: string };

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error("load failed");
  return (await res.json()) as unknown;
}

export function parseRuns(body: unknown): Runs {
  if (!isObject(body) || body.ok !== true || !isObject(body.labels) || !isObject(body.replay)) {
    throw new Error("shape");
  }
  const labels: Rec = body.labels;
  if (labels.replay !== LABELS.replay || labels.persona !== LABELS.persona) {
    throw new Error("labels");
  }
  const list = body.replay.windows;
  if (!Array.isArray(list)) throw new Error("shape");
  const windows = list.filter(
    (w): w is Win => isObject(w) && typeof w.id === "string" && ID_RE.test(w.id),
  );
  const source = typeof body.replay.source_label === "string" ? body.replay.source_label : "";
  return { windows, sourceLabel: source };
}

export function parseReplay(body: unknown, id: string): Win {
  if (!isObject(body) || body.ok !== true || !isObject(body.window)) throw new Error("shape");
  if (body.window.id !== id) throw new Error("shape");
  return body.window;
}

export function useRuns() {
  return useQuery({
    queryKey: ["runs"],
    queryFn: async () => parseRuns(await getJson("/api/runs")),
  });
}

/** `id` must pass ID_RE before any request; otherwise the query stays off. */
export function useReplay(id: string | null) {
  const valid = id !== null && ID_RE.test(id);
  return useQuery({
    queryKey: ["replay", id],
    enabled: valid,
    queryFn: async () =>
      parseReplay(await getJson(`/api/replay/${encodeURIComponent(id ?? "")}`), id ?? ""),
  });
}
