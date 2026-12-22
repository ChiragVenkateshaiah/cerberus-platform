import { describe, expect, it } from "bun:test";

import {
  allFixedText,
  BANNED_WORDS,
  findingDetails,
  headlineCount,
  parseSecurity,
  REASON_TEXT,
  ruleClass,
  SEVERITIES,
  SEVERITY_TEXT,
  shortId,
  shortSha,
  STATE_TEXT,
  STATES,
  SUMMARY_KEYS,
  summaryText,
  TOOL_TEXT,
  TOOLS,
  ACCEPTED_REASONS,
  type Finding,
} from "./security";
import { body, CLOSED, HOSTILE, ID_A, OPEN_UNKNOWN, SNAPSHOT, withFindings } from "../test/data";

const GATE_TEXT_KEYS = ["tool_reported", "tool_not_run", "open_findings", "fixed_findings", "accepted_findings"];

describe("the text table", () => {
  it("has a sentence for every tool, severity, state, reason and summary key the contract names", () => {
    expect(Object.keys(TOOL_TEXT).sort()).toEqual([...TOOLS].sort());
    expect(Object.keys(SEVERITY_TEXT).sort()).toEqual([...SEVERITIES].sort());
    expect(Object.keys(STATE_TEXT).sort()).toEqual([...STATES].sort());
    expect(Object.keys(REASON_TEXT).sort()).toEqual([...ACCEPTED_REASONS].sort());
    expect<string[]>([...SUMMARY_KEYS]).toEqual(GATE_TEXT_KEYS);
    for (const key of SUMMARY_KEYS) {
      expect(summaryText({ key, tool: "codeql", ids: [] }).length).toBeGreaterThan(5);
    }
  });

  it("holds none of the banned words", () => {
    for (const text of allFixedText()) expect(text).not.toMatch(BANNED_WORDS);
  });

  it("says 'the tool reported 0' for a tool with no findings", () => {
    expect(summaryText({ key: "tool_reported", tool: "pip-audit", ids: [] })).toContain("the tool reported 0 findings");
    expect(summaryText({ key: "tool_reported", tool: "pip-audit", ids: [ID_A] })).toContain("the tool reported 1 finding.");
  });

  it("classes a rule id by its prefix", () => {
    expect(ruleClass("py/sql-injection")).toBe("code");
    expect(ruleClass("GHSA-test")).toBe("advisory");
    expect(ruleClass("csp/inline")).toBe("policy");
    expect(ruleClass("whatever")).toBe("other");
    expect(ruleClass(null)).toBe("other");
  });
});

describe("the headline count", () => {
  it("counts critical, high and unknown, and not medium or low", () => {
    const c = parseSecurity(body(OPEN_UNKNOWN)).counts;
    expect(headlineCount(c)).toBe(1);
    const all = parseSecurity(
      body(
        withFindings(
          (["critical", "high", "medium", "low", "unknown"] as const).map((severity, i) => ({
            id: String(i).repeat(64),
            tool: "pip-audit",
            rule_id: "r",
            severity,
            state: "open",
            advisory_id: null,
            package: null,
            location: null,
            fixed_in_pr: null,
            accepted_reason: null,
          })),
        ),
      ),
    ).counts;
    expect(headlineCount(all)).toBe(3);
  });

  it("is 0 for the committed snapshot", () => {
    expect(headlineCount(parseSecurity(body()).counts)).toBe(0);
  });
});

describe("the open-finding redaction rule", () => {
  const base: Finding = {
    id: ID_A,
    tool: "pip-audit",
    ruleId: "GHSA-test",
    severity: "high",
    state: "open",
    advisoryId: "GHSA-cccc-ffff-gggg",
    pkg: "leaky-package",
    path: "console/secret_file.py",
    line: 77,
    fixedInPr: 12,
    reason: null,
  };
  it("shows no detail for an open finding even when the data carries it", () => {
    expect(findingDetails(base)).toEqual([]);
  });
  it("shows package, advisory, path, line and PR for a fixed finding", () => {
    expect(findingDetails({ ...base, state: "fixed" }).map((d) => d.label)).toEqual([
      "Package",
      "Advisory",
      "Path",
      "Fixed in PR",
    ]);
    expect(findingDetails({ ...base, state: "fixed" })[2].value).toBe("console/secret_file.py:77");
  });
  it("shows no PR number for an accepted finding", () => {
    expect(findingDetails({ ...base, state: "accepted" }).map((d) => d.label)).not.toContain("Fixed in PR");
  });
  it("parse keeps the detail of an open finding, and the rule still hides it", () => {
    const f = parseSecurity(body(OPEN_UNKNOWN)).findings[0];
    expect(f.pkg).toBe("leaky-package");
    expect(findingDetails(f)).toEqual([]);
  });
});

describe("parseSecurity", () => {
  it("reads the committed snapshot", () => {
    const s = parseSecurity(body());
    expect(s.tools).toHaveLength(4);
    expect(s.tools.filter((t) => !t.ran).map((t) => t.name)).toEqual(["codeql", "bun-audit", "playwright-csp"]);
    expect(s.findings).toEqual([]);
    expect(shortSha(s.sha)).toBe((SNAPSHOT.commit_sha as string).slice(0, 7));
    expect(s.date).toBe((SNAPSHOT.generated_at as string).slice(0, 10));
  });
  it("shows the short form of an id", () => {
    expect(shortId(ID_A)).toBe("aaaaaaaa");
  });
  it("refuses a wrong top-level shape", () => {
    for (const bad of [null, [], {}, { ok: false, security: {} }, { ok: true }, { ok: true, security: { schema_version: 2 } }]) {
      expect(() => parseSecurity(bad)).toThrow();
    }
    expect(() => parseSecurity(body({ ...SNAPSHOT, counts: { ...(SNAPSHOT.counts as object), open: -1 } }))).toThrow();
    expect(() => parseSecurity(body({ ...SNAPSHOT, tools: "x" }))).toThrow();
  });
  it("keeps a closed finding's detail", () => {
    const s = parseSecurity(body(CLOSED));
    expect(findingDetails(s.findings[0]).map((d) => d.value)).toEqual([
      "somepkg",
      "GHSA-cccc-ffff-gggg",
      "console/cerberus_app/data.py:42",
      "#321",
    ]);
  });
  it("drops every hostile string: only enum members and pattern matches survive", () => {
    const s = parseSecurity(body(HOSTILE as never));
    expect(JSON.stringify(s)).not.toMatch(/<script|<img|onerror/);
    expect(s.sha).toBeNull();
    expect(s.date).toBeNull();
    expect(s.tools[0].name).toBeNull();
    expect(s.tools[0].version).toBeNull();
    expect(s.findings[0].severity).toBeNull();
    expect(s.findings[1].pkg).toBeNull();
    expect(s.findings[1].path).toBeNull();
    expect(s.summary).toEqual([{ key: "tool_reported", tool: null, ids: [] }]);
  });
});
