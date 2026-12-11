// The Security checks screen: the shape check and the FIXED text table (ADR 0037 D13, D14).
// Every sentence on the screen comes from a table in this file. A snapshot string reaches the
// page only if it is an allowlisted id (version, sha, rule id, finding id, advisory id, package,
// path) that passes the same pattern the server gate uses, and then only in a monospace span.
// Anything else shows a fixed "not shown" text. Open findings never show a package, an advisory
// id, a path or a line, even if the data carries them.
import { isObject, type Rec } from "@/lib/replay";

export const TOOLS = ["codeql", "pip-audit", "npm-audit", "playwright-csp"] as const;
export const SEVERITIES = ["critical", "high", "medium", "low", "unknown"] as const;
export const STATES = ["open", "fixed", "accepted"] as const;
export const SUMMARY_KEYS = [
  "tool_reported",
  "tool_not_run",
  "open_findings",
  "fixed_findings",
  "accepted_findings",
] as const;
export const ACCEPTED_REASONS = [
  "false_positive",
  "not_reachable",
  "dev_only",
  "no_fix_available",
  "risk_accepted",
] as const;

export type Tool = (typeof TOOLS)[number];
export type Severity = (typeof SEVERITIES)[number];
export type State = (typeof STATES)[number];
export type SummaryKey = (typeof SUMMARY_KEYS)[number];
export type Reason = (typeof ACCEPTED_REASONS)[number];

// ---- the fixed text table ---------------------------------------------------------------

export const TOOL_TEXT: Record<Tool, string> = {
  codeql: "CodeQL, code analysis",
  "pip-audit": "pip-audit, Python package advisories",
  "npm-audit": "npm audit, JavaScript package advisories",
  "playwright-csp": "Playwright policy test, browser content policy",
};
export const SEVERITY_TEXT: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  unknown: "Unknown (counted as high)",
};
export const STATE_TEXT: Record<State, string> = {
  open: "Open",
  fixed: "Fixed",
  accepted: "Accepted",
};
export const REASON_TEXT: Record<Reason, string> = {
  false_positive: "the tool was wrong",
  not_reachable: "the code is not reachable",
  dev_only: "used in development only",
  no_fix_available: "no fix exists yet",
  risk_accepted: "the owner took the risk",
};
// The rule id class. The id itself shows in a monospace span; this is the sentence for it.
export const RULE_CLASS_TEXT = {
  code: "A code analysis rule",
  advisory: "A known-vulnerability advisory",
  policy: "A browser content policy rule",
  other: "A rule of another kind",
} as const;
export type RuleClass = keyof typeof RULE_CLASS_TEXT;

export const UNKNOWN_TOOL = "A tool the app does not know";
export const UNKNOWN_SEVERITY = "A severity the app does not know";
export const UNKNOWN_STATE = "A state the app does not know";
export const NOT_SHOWN = "not shown";

export const TITLE = "Security checks";
export const INTRO =
  "Results of scans run on this repository, recorded in a file. The wording on this screen is fixed text. No scanner message is shown.";
export const HEADLINE_LABEL = "open at high, critical or unknown severity";
export const ZERO_NOTE =
  "A zero means the tool reported 0. It says nothing about what the tool did not check.";
export const CAVEAT = "These checks ran on that commit and date. They are checks, not a guarantee.";
export const SUMMARY_LABEL = "Summary written by a script from the rows below (no model)";
export const EMPTY_FINDINGS = "No findings are recorded in this snapshot.";
export const NOT_RUN = "not run";
export const OPEN_NOTE =
  "An open finding shows its tool, rule and severity only. Details appear once it is fixed or accepted.";
export const NO_CITES = "cites no finding";

// ---- the shape ----------------------------------------------------------------------------

const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+_~-]{0,31}$/;
const SHA40_RE = /^[0-9a-f]{40}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const RULE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;
const PACKAGE_RE = /^(?=.{1,100}$)(@[a-z0-9][a-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ADVISORY_RE = /^(GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,7})$/;
const PATH_RE =
  /^(?:\.github|agents|console|docs|observability|orchestration|terraform|tools|transform)\/(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]{0,198}$/;
const TIME_RE = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d)?Z$/;

export type ToolRow = {
  name: Tool | null;
  version: string | null;
  ran: boolean;
  exitCode: number | null;
};
export type Finding = {
  id: string | null;
  tool: Tool | null;
  ruleId: string | null;
  severity: Severity | null;
  state: State | null;
  advisoryId: string | null;
  pkg: string | null;
  path: string | null;
  line: number | null;
  fixedInPr: number | null;
  reason: Reason | null;
};
export type Counts = {
  total: number;
  open: number;
  fixed: number;
  accepted: number;
  openCritical: number;
  openHigh: number;
  openMedium: number;
  openLow: number;
  openUnknown: number;
  dropped: number;
};
export type SummaryRow = { key: SummaryKey; tool: Tool | null; ids: string[] };
export type Snapshot = {
  date: string | null;
  time: string | null;
  sha: string | null;
  tools: ToolRow[];
  findings: Finding[];
  counts: Counts;
  summary: SummaryRow[];
};

function member<T extends string>(list: readonly T[], value: unknown): T | null {
  return typeof value === "string" ? (list.find((x) => x === value) ?? null) : null;
}
function matching(re: RegExp, value: unknown): string | null {
  return typeof value === "string" && re.test(value) ? value : null;
}
function wholeNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error("shape");
  return value;
}
function optInt(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}
function listOf(value: unknown): Rec[] {
  if (!Array.isArray(value)) throw new Error("shape");
  return value.filter(isObject);
}

/** Check the /api/security body. Any wrong top-level shape is one fixed failure. */
export function parseSecurity(body: unknown): Snapshot {
  if (!isObject(body) || body.ok !== true || !isObject(body.security)) throw new Error("shape");
  const doc = body.security;
  if (doc.schema_version !== 1) throw new Error("schema");
  const c = doc.counts;
  if (!isObject(c)) throw new Error("shape");
  const counts: Counts = {
    total: wholeNumber(c.total),
    open: wholeNumber(c.open),
    fixed: wholeNumber(c.fixed),
    accepted: wholeNumber(c.accepted),
    openCritical: wholeNumber(c.open_critical),
    openHigh: wholeNumber(c.open_high),
    openMedium: wholeNumber(c.open_medium),
    openLow: wholeNumber(c.open_low),
    openUnknown: wholeNumber(c.open_unknown),
    dropped: wholeNumber(c.dropped),
  };
  const tools = listOf(doc.tools).map(
    (t): ToolRow => ({
      name: member(TOOLS, t.name),
      version: matching(VERSION_RE, t.version),
      ran: t.ran === true,
      exitCode:
        t.ran === true && typeof t.exit_code === "number" && Number.isInteger(t.exit_code)
          ? t.exit_code
          : null,
    }),
  );
  const findings = listOf(doc.findings).map((f): Finding => {
    const loc = isObject(f.location) ? f.location : {};
    return {
      id: matching(HEX64_RE, f.id),
      tool: member(TOOLS, f.tool),
      ruleId: matching(RULE_RE, f.rule_id),
      severity: member(SEVERITIES, f.severity),
      state: member(STATES, f.state),
      advisoryId: matching(ADVISORY_RE, f.advisory_id),
      pkg: matching(PACKAGE_RE, f.package),
      path: matching(PATH_RE, loc.path),
      line: optInt(loc.line, 9_999_999),
      fixedInPr: optInt(f.fixed_in_pr, 99999),
      reason: member(ACCEPTED_REASONS, f.accepted_reason),
    };
  });
  const summary = listOf(doc.summary).flatMap((s): SummaryRow[] => {
    const key = member(SUMMARY_KEYS, s.text_key);
    if (key === null) return [];
    const ids = Array.isArray(s.finding_ids)
      ? s.finding_ids.flatMap((i: unknown) => {
          const ok = matching(HEX64_RE, i);
          return ok === null ? [] : [ok];
        })
      : [];
    return [{ key, tool: member(TOOLS, s.tool), ids }];
  });
  const when = typeof doc.generated_at === "string" ? TIME_RE.exec(doc.generated_at) : null;
  return {
    date: when ? when[1] : null,
    time: when ? when[2] : null,
    sha: matching(SHA40_RE, doc.commit_sha),
    tools,
    findings,
    counts,
    summary,
  };
}

// ---- derived text ----------------------------------------------------------------------

/** The headline count: open at critical, high or unknown. Open `unknown` counts as high. */
export function headlineCount(counts: Counts): number {
  return counts.openCritical + counts.openHigh + counts.openUnknown;
}

export function shortSha(sha: string | null): string | null {
  return sha === null ? null : sha.slice(0, 7);
}

/** The short form of a finding id: the first 8 characters of its 64 hex. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function ruleClass(ruleId: string | null): RuleClass {
  if (ruleId === null) return "other";
  if (/^(py|js|javascript|python|actions)\//.test(ruleId)) return "code";
  if (/^(GHSA|CVE|PYSEC|OSV)\b/.test(ruleId)) return "advisory";
  if (/^csp\b/i.test(ruleId)) return "policy";
  return "other";
}

export function toolText(name: Tool | null): string {
  return name === null ? UNKNOWN_TOOL : TOOL_TEXT[name];
}

function countOf(n: number): string {
  return `${n} ${n === 1 ? "finding" : "findings"}`;
}

/** One sentence per summary row. The words are fixed; only the count and the tool name vary. */
export function summaryText(row: SummaryRow): string {
  const n = row.ids.length;
  switch (row.key) {
    case "tool_reported":
      return `${toolText(row.tool)}: the tool reported ${n}${n === 1 ? " finding" : " findings"}.`;
    case "tool_not_run":
      return `${toolText(row.tool)}: not run for this snapshot, so it reported nothing.`;
    case "open_findings":
      return `${countOf(n)} open.`;
    case "fixed_findings":
      return `${countOf(n)} fixed.`;
    case "accepted_findings":
      return `${countOf(n)} accepted.`;
  }
}

export type Detail = { label: string; value: string };

/**
 * The detail lines a finding may show. An open finding shows none, whatever the data holds.
 * A fixed or accepted one may show package, advisory id, path, line and the fixing PR number.
 */
export function findingDetails(f: Finding): Detail[] {
  if (f.state !== "fixed" && f.state !== "accepted") return [];
  const out: Detail[] = [];
  if (f.pkg !== null) out.push({ label: "Package", value: f.pkg });
  if (f.advisoryId !== null) out.push({ label: "Advisory", value: f.advisoryId });
  if (f.path !== null) {
    out.push({ label: "Path", value: f.line !== null ? `${f.path}:${f.line}` : f.path });
  }
  if (f.state === "fixed" && f.fixedInPr !== null) {
    out.push({ label: "Fixed in PR", value: `#${f.fixedInPr}` });
  }
  return out;
}

/** Every fixed sentence of the screen, for the banned-words scan. */
export function allFixedText(): string[] {
  return [
    ...Object.values(TOOL_TEXT),
    ...Object.values(SEVERITY_TEXT),
    ...Object.values(STATE_TEXT),
    ...Object.values(REASON_TEXT),
    ...Object.values(RULE_CLASS_TEXT),
    UNKNOWN_TOOL,
    UNKNOWN_SEVERITY,
    UNKNOWN_STATE,
    NOT_SHOWN,
    TITLE,
    INTRO,
    HEADLINE_LABEL,
    ZERO_NOTE,
    CAVEAT,
    SUMMARY_LABEL,
    EMPTY_FINDINGS,
    NOT_RUN,
    OPEN_NOTE,
    NO_CITES,
    ...SUMMARY_KEYS.flatMap((key) =>
      [0, 1, 2].map((n) => summaryText({ key, tool: "codeql", ids: Array<string>(n).fill("") })),
    ),
  ];
}

/** Words the screen text must never hold (ADR 0037 D13, D14). */
export const BANNED_WORDS = /\b(secure|production|agents?|clean|safe|passed)\b/i;
