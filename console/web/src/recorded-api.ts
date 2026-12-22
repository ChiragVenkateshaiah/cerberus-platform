// The read-only recorded endpoints of the local server (console/cerberus_app/server.py): GET only,
// same origin, no token. Each body is parsed as unknown and checked by the parsers before use.
// Any failure, from the request or from the body, is one fixed text. Server text never reaches the page.
import { ID_RE, isObject, type Rec, type Win } from "./lib/replay";
import { parseSecurity, type Snapshot } from "./lib/security";

export const LABELS = { replay: "synthetic", persona: "(fictional)" } as const;
export const LOAD_FAILED = "The recorded data did not load.";
// Unverified: no repo source sets these two values. The largest recorded file is 97,464 bytes
// (observability/showcase/explorer.json, measured with stat), so the cap leaves room for growth.
export const TIMEOUT_MS = 10_000;
export const MAX_BYTES = 1_048_576;

export type Runs = {
  windows: Win[];
  sourceLabel: string;
  runs: Rec[];
  runLabel: string;
  /** Repository paths the server lists in generated_from. A source path shows only if listed. */
  sources: string[];
};

export type RunDetail = { facts: Rec[]; checks: Rec[] };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type RecordedOptions = {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxBytes?: number;
};

/** The one failure of this module. Its text is fixed; the cause is never copied in. */
export class RecordedError extends Error {
  constructor() {
    super(LOAD_FAILED);
    this.name = "RecordedError";
  }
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
  // Runs: objects with an id that passes the id rule. The run list is optional for the replay.
  const runList = Array.isArray(body.runs) ? body.runs : [];
  const runs = runList.filter(
    (r): r is Rec => isObject(r) && typeof r.id === "string" && ID_RE.test(r.id),
  );
  const runLabel = typeof labels.run === "string" ? labels.run : "";
  const sources = (Array.isArray(body.generated_from) ? body.generated_from : [])
    .filter((g): g is Rec => isObject(g) && typeof g.path === "string")
    .map((g) => g.path as string);
  return { windows, sourceLabel: source, runs, runLabel, sources };
}

export function parseReplay(body: unknown, id: string): Win {
  if (!isObject(body) || body.ok !== true || !isObject(body.window)) throw new Error("shape");
  if (body.window.id !== id) throw new Error("shape");
  return body.window;
}

export function parseRunDetail(body: unknown, id: string): RunDetail {
  if (!isObject(body) || body.ok !== true || body.id !== id || !isObject(body.detail)) {
    throw new Error("shape");
  }
  const { facts, checks } = body.detail;
  return {
    facts: Array.isArray(facts) ? facts.filter(isObject) : [],
    checks: Array.isArray(checks) ? checks.filter(isObject) : [],
  };
}

export function settings(opts: RecordedOptions): Required<RecordedOptions> {
  return {
    fetchImpl: opts.fetchImpl ?? ((url, init) => fetch(url, init)),
    timeoutMs: opts.timeoutMs ?? TIMEOUT_MS,
    maxBytes: opts.maxBytes ?? MAX_BYTES,
  };
}

/** Reads the body as text. Stops with an error once the body passes maxBytes. */
async function readBounded(res: Response, maxBytes: number): Promise<string> {
  const declared = res.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) throw new RecordedError();
  if (res.body === null) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new RecordedError();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** GET one path. The request ends at the timeout. Any failure throws RecordedError. */
export async function getJson(url: string, opts: Required<RecordedOptions>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchImpl(url, {
      method: "GET",
      credentials: "same-origin",
      redirect: "error",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) throw new RecordedError();
    return JSON.parse(await readBounded(res, opts.maxBytes)) as unknown;
  } catch {
    throw new RecordedError();
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch, then check the body with the parser. Any failure, of either step, is the fixed text. */
async function load<T>(url: string, parse: (body: unknown) => T, opts: RecordedOptions): Promise<T> {
  const cfg = settings(opts);
  try {
    return parse(await getJson(url, cfg));
  } catch {
    throw new RecordedError();
  }
}

export function loadRuns(opts: RecordedOptions = {}): Promise<Runs> {
  return load("/api/runs", parseRuns, opts);
}

/** The id must pass ID_RE before any request. Otherwise the call fails and no request is sent. */
export async function loadReplay(id: string, opts: RecordedOptions = {}): Promise<Win> {
  if (!ID_RE.test(id)) throw new RecordedError();
  return load(`/api/replay/${encodeURIComponent(id)}`, (body) => parseReplay(body, id), opts);
}

/** The id must pass ID_RE before any request. Otherwise the call fails and no request is sent. */
export async function loadRunDetail(id: string, opts: RecordedOptions = {}): Promise<RunDetail> {
  if (!ID_RE.test(id)) throw new RecordedError();
  return load(`/api/runs/${encodeURIComponent(id)}`, (body) => parseRunDetail(body, id), opts);
}

export function loadSecurity(opts: RecordedOptions = {}): Promise<Snapshot> {
  return load("/api/security", parseSecurity, opts);
}
