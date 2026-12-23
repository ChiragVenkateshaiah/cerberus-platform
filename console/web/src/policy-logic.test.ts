// The tool policy dialog read (card 21.20s, PR 2): a reply that comes after the dialog closed is dropped, and a failed
// read shows the failed state. The read is faked; no DOM is used.
import { expect, test } from "bun:test";
import type { PolicyView } from "console-client-core";
import { createPolicyRead, type PolicyShown } from "./policy-logic";

const VIEW = { ok: true, scope: "cerberus", live: false, decisions: false, limits: {}, rows: [] } as unknown as PolicyView;

function setup(reply: () => Promise<{ ok: true; view: PolicyView } | { ok: false }>) {
  const shown: (PolicyShown | null)[] = [];
  const read = createPolicyRead(reply, (value) => shown.push(value));
  return { read, shown };
}

test("open shows loading at once, then the ready view", async () => {
  const { read, shown } = setup(async () => ({ ok: true, view: VIEW }));
  read.open();
  expect(shown).toEqual([{ state: "loading" }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown).toEqual([{ state: "loading" }, { state: "ready", view: VIEW }]);
});

test("a failed read shows the failed state", async () => {
  const { read, shown } = setup(async () => ({ ok: false }));
  read.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.at(-1)).toEqual({ state: "failed" });
});

test("a double open keeps the second reply when the first reply comes last", async () => {
  const SECOND = { ...VIEW, scope: "generic" } as unknown as PolicyView;
  const releases: ((value: { ok: true; view: PolicyView }) => void)[] = [];
  const { read, shown } = setup(() => new Promise((resolve) => releases.push(resolve)));
  read.open();
  read.open();
  releases[1]?.({ ok: true, view: SECOND });
  await new Promise((resolve) => setTimeout(resolve, 0));
  releases[0]?.({ ok: true, view: VIEW });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.at(-1)).toEqual({ state: "ready", view: SECOND });
});

test("a reply that comes after close is dropped", async () => {
  let release: (value: { ok: true; view: PolicyView }) => void = () => {};
  const { read, shown } = setup(() => new Promise((resolve) => (release = resolve)));
  read.open();
  read.close();
  release({ ok: true, view: VIEW });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown).toEqual([{ state: "loading" }, null]);
});
