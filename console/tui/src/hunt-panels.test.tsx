// Tester lane T4 (hunt): every panel with schema-valid server replies full of hostile text (C1, C2). The fake API returns random valid
// objects built from the generated schema, with hostile strings in each field that has no pattern.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConsoleStore, createTabSet, SCHEMAS, type Api, type Node } from "console-client-core";
import { App } from "./app";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const HEX = "0123456789abcdef";
const hex = (r: () => number, n: number) => Array.from({ length: n }, () => HEX[Math.floor(r() * 16)]).join("");
const BAD = ["\x1b]52;c;QUJD\x07", "\x1b[2J", "\x1b]8;;http://x.invalid\x07L\x1b]8;;\x07", "\u202e", "\u200b", "\ufeff", "\ud800", "\x9b31m", "\x00", "\r", "\n", "\t", "\u{1F600}", "\u00e9", "123456789012", "arn:aws:iam::123456789012:role/r", "<<TOOL_OUTPUT", "word", " "];

function gen(node: Node, r: () => number, depth = 0): unknown {
  switch (node.t) {
    case "string": {
      const p = node.pattern;
      if (p === "^[0-9a-f]{32}$") return hex(r, 32);
      if (p === "^[0-9a-f]{32}(#[1-9][0-9]{0,2})?$") return hex(r, 32) + "#2";
      if (p === "^[0-9a-f]{64}$") return hex(r, 64);
      if (p === "^(absent|sha256:[0-9a-f]{64})$") return "absent";
      if (p === "^[a-z_ -]{1,40}$") return "ok_name";
      if (p === "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$") return "Abc.1";
      if (p === "^([0-9]+ of [0-9]+)?$") return "3 of 9";
      if (p === "^(triage|review):[A-Za-z0-9][A-Za-z0-9._-]{0,63}$") return "triage:a1";
      if (p === "^[ -~]*$") return "printable";
      if (p === "^[\\n -~]*$") return "printable\ntext";
      let s = Array.from({ length: 1 + Math.floor(r() * 6) }, () => pick(r, BAD)).join("");
      s = [...s].slice(0, node.maxLength ?? 400).join("");
      while ([...s].length < (node.minLength ?? 0)) s += "x";
      return s;
    }
    case "integer":
      return Math.floor(r() * 500);
    case "boolean":
      return r() < 0.5;
    case "const":
      return node.v;
    case "enum":
      return pick(r, node.values);
    case "ref":
      return gen(SCHEMAS[node.name]!, r, depth);
    case "union":
      return gen(pick(r, node.members), r, depth + 1);
    case "array":
      return Array.from({ length: depth > 3 ? 0 : 1 + Math.floor(r() * 5) }, () => gen(node.items, r, depth + 1));
    case "map":
      return Object.fromEntries(Array.from({ length: 2 }, (_, i) => [`k${i}`, gen(node.values, r, depth + 1)]));
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node.props)) if (node.required.includes(k) || r() < 0.6) out[k] = gen(v, r, depth + 1);
      return out;
    }
  }
}

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-panels-"));
  mkdirSync(join(root, "exports"), { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function foreign(frame: string): string[] {
  return [...frame].filter((ch) => (ch.charCodeAt(0) > 126 || (ch.charCodeAt(0) < 32 && ch !== "\n")) && !(ch >= "\u2500" && ch <= "\u259f"));
}

test("hunt C1: panels fed hostile schema-valid replies show printable ASCII only, and the client stays alive (4 seeds)", async () => {
  const unhandled: unknown[] = [];
  const on = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", on);
  try {
    for (let seed = 1; seed <= 4; seed++) {
      const r = rng(55_000 + seed);
      const reply = (shape: string) => async () => gen(SCHEMAS[shape]!, r);
      const sid = hex(r, 32);
      const api = {
        listModels: reply("ModelList"),
        listSessions: reply("SessionList"),
        getHistory: async () => ({ ...(gen(SCHEMAS.HistoryPage!, r) as object), session_id: sid }),
        getRun: async (id: string) => ({ ...(gen(SCHEMAS.RunView!, r) as object), session_id: id }),
        getFindings: reply("FindingsList"),
        getPolicy: reply("PolicyView"),
        aws: reply("AwsView"),
        createSession: reply("SessionCreated"),
        createTurn: reply("TurnAccepted"),
        cancelTurn: reply("CancelAccepted"),
        deleteSession: reply("Deleted"),
        createDecision: reply("DecisionAccepted"),
        streamEvents: async () => {},
      } as unknown as Api;
      const sent: string[] = [];
      const tabs = createTabSet({ makeTab: () => ({ store: createConsoleStore(), session: { running: false, async send(t: string) { sent.push(t); }, async cancel() {}, setModel() {} } as never }) as never });
      const setup = await testRender(
        () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} importDir={join(root, "exports")} writeExport={async () => "saved.txt in ~/.cerberus/exports"} />,
        { width: 120, height: 45, exitOnCtrlC: false },
      );
      try {
        const store = tabs.active().store;
        store.dispatch({ type: "session/opened", id: sid, model: "m", turn: 2 });
        store.dispatch({ type: "models/loaded", models: (gen(SCHEMAS.ModelList!, r) as { models: never[] }).models });
        const other = hex(r, 32);
        for (const cmd of ["/sessions", "/findings", "/policy", "/run", `/compare ${other}`, `/compare ${other} ${hex(r, 32)}`, "/runs", "/cost", "/export", "/tools", "/templates", "/help", "/model", "/tabs", "/status"]) {
          await setup.mockInput.typeText(cmd);
          setup.mockInput.pressEnter();
          await Bun.sleep(25);
          // Walk the panel with keys that every list and dialog takes.
          if (cmd === "/policy") expect(setup.captureCharFrame()).toContain("Tool policy");
          await setup.mockInput.pressKeys(["\x1b[B", "\x1b[B", "\x1b[6~", "\x1b[F", "\x1b[H", "\r"]);
          await Bun.sleep(10);
          await setup.renderOnce();
          const bad = foreign(setup.captureCharFrame());
          if (bad.length > 0) throw new Error(`seed ${seed} ${cmd}: hostile glyph in the frame: ${JSON.stringify(bad.slice(0, 5))}`);
          await setup.mockInput.pressKeys(["\x1b", "\x1b", "\x1b", ...Array<string>(30).fill("\x7f")]);
        }
        expect(sent).toEqual([]);
        expect(setup.captureCharFrame()).toContain("FAKE MODEL");
      } finally {
        await setup.dispose();
      }
    }
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", on);
  }
}, 60_000);
