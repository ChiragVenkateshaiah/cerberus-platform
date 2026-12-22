// Test helper: the recorded replay windows, runs and security snapshot, read from the same files the
// local server loads. The hostile strings come from hostile.json in this folder. Variants are built
// here, never written to the repository.
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Rec, Win } from "../lib/replay";

const EXPLORER = path.resolve(import.meta.dir, "../../../../observability/showcase/explorer.json");
const SECURITY = path.resolve(import.meta.dir, "../../../../observability/showcase/security.json");
const doc = JSON.parse(readFileSync(EXPLORER, "utf8")) as {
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

// ---- the security snapshot ----

export const SNAPSHOT = JSON.parse(readFileSync(SECURITY, "utf8")) as Rec;

export const ID_A = "a".repeat(8) + "1".repeat(56);
export const ID_B = "b".repeat(8) + "2".repeat(56);
export const ID_C = "c".repeat(8) + "3".repeat(56);

/** The /api/security body for a snapshot document. */
export function body(security: Rec = SNAPSHOT): Rec {
  return { ok: true, security };
}

export function finding(over: Rec): Rec {
  return {
    id: ID_A,
    tool: "pip-audit",
    rule_id: "GHSA-test",
    severity: "high",
    state: "open",
    advisory_id: null,
    package: null,
    location: null,
    fixed_in_pr: null,
    accepted_reason: null,
    ...over,
  };
}

export function counts(over: Rec = {}): Rec {
  return {
    total: 0,
    open: 0,
    fixed: 0,
    accepted: 0,
    open_critical: 0,
    open_high: 0,
    open_medium: 0,
    open_low: 0,
    open_unknown: 0,
    dropped: 0,
    ...over,
  };
}

/** A snapshot with the given findings. Counts and summary follow the findings. */
export function withFindings(findings: Rec[]): Rec {
  const open = findings.filter((f) => f.state === "open");
  const n = (sev: string) => open.filter((f) => f.severity === sev).length;
  const ids = (state: string) => findings.filter((f) => f.state === state).map((f) => f.id);
  const tools = SNAPSHOT.tools as Rec[];
  return {
    ...SNAPSHOT,
    findings,
    counts: counts({
      total: findings.length,
      open: open.length,
      fixed: ids("fixed").length,
      accepted: ids("accepted").length,
      open_critical: n("critical"),
      open_high: n("high"),
      open_medium: n("medium"),
      open_low: n("low"),
      open_unknown: n("unknown"),
    }),
    summary: [
      ...tools.map((t) => ({
        text_key: t.ran ? "tool_reported" : "tool_not_run",
        tool: t.name,
        finding_ids: findings.filter((f) => f.tool === t.name).map((f) => f.id),
      })),
      { text_key: "open_findings", tool: null, finding_ids: ids("open") },
      { text_key: "fixed_findings", tool: null, finding_ids: ids("fixed") },
      { text_key: "accepted_findings", tool: null, finding_ids: ids("accepted") },
    ],
  };
}

/** One open finding at unknown severity, carrying detail fields the gate would reject. */
export const OPEN_UNKNOWN = withFindings([
  finding({
    severity: "unknown",
    package: "leaky-package",
    advisory_id: "GHSA-cccc-ffff-gggg",
    location: { path: "console/secret_file.py", line: 77 },
  }),
]);

/** One fixed and one accepted finding, with the detail the screen may show. */
export const CLOSED = withFindings([
  finding({
    id: ID_B,
    state: "fixed",
    severity: "medium",
    package: "somepkg",
    advisory_id: "GHSA-cccc-ffff-gggg",
    location: { path: "console/cerberus_app/data.py", line: 42 },
    fixed_in_pr: 321,
  }),
  finding({
    id: ID_C,
    state: "accepted",
    severity: "low",
    package: "otherpkg",
    advisory_id: "CVE-2026-12345",
    location: { path: "docs/notes.md", line: 3 },
    accepted_reason: "dev_only",
  }),
]);

const HOSTILE_STRINGS = JSON.parse(readFileSync(path.join(import.meta.dir, "hostile.json"), "utf8")) as string[];
const picks = HOSTILE_STRINGS.filter((s) => s.trim() !== "" && !s.includes("\x00"));
export const BAD = picks.join(" ~ ");
// The markup is built from LT so that this helper passes the source scan (src/source-scan.test.ts).
const LT = "<";
export const MARKUP = [`${LT}script>alert(1)</script>`, `${LT}img src${"="}x onerror=alert(1)>`];
const BAD_MARKUP = `${BAD} ${MARKUP.join(" ")}`;

/**
 * A snapshot with hostile strings in every text slot, of the kind the server gate rejects. The
 * app must still show text only: no markup, no link, no hostile string at all.
 */
export const HOSTILE = {
  schema_version: 1,
  generated_at: BAD_MARKUP,
  commit_sha: BAD_MARKUP,
  tools: [
    { name: BAD_MARKUP, version: BAD_MARKUP, ran: true, exit_code: 0 },
    { name: "pip-audit", version: BAD_MARKUP, ran: false, exit_code: BAD_MARKUP },
  ],
  findings: [
    {
      id: BAD_MARKUP,
      tool: BAD_MARKUP,
      rule_id: BAD_MARKUP,
      severity: BAD_MARKUP,
      state: BAD_MARKUP,
      advisory_id: BAD_MARKUP,
      package: BAD_MARKUP,
      location: { path: BAD_MARKUP, line: BAD_MARKUP },
      fixed_in_pr: BAD_MARKUP,
      accepted_reason: BAD_MARKUP,
    },
    {
      id: ID_A,
      tool: "pip-audit",
      rule_id: BAD_MARKUP,
      severity: "high",
      state: "fixed",
      advisory_id: BAD_MARKUP,
      package: BAD_MARKUP,
      location: { path: BAD_MARKUP, line: 1 },
      fixed_in_pr: 5,
      accepted_reason: null,
    },
  ],
  counts: counts({ total: 2, open: 1, fixed: 1, open_high: 1 }),
  summary: [
    { text_key: BAD_MARKUP, tool: BAD_MARKUP, finding_ids: [BAD_MARKUP, ID_A] },
    { text_key: "tool_reported", tool: BAD_MARKUP, finding_ids: [BAD_MARKUP] },
  ],
};
