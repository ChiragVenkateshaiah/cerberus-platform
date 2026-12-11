import { describe, expect, it } from "vitest";

import {
  initialPlayer,
  issuerInEvidence,
  itemSentence,
  numbersOf,
  outcomeInfo,
  playerReducer,
  replayItems,
  resolveCite,
  truthText,
  type PlayerState,
  type Win,
} from "@/lib/replay";
import { win } from "@/test/windows";

describe("resolveCite", () => {
  const w01 = win("w01");
  const num = numbersOf(w01)[0];

  it("resolves a cite that names a real cell holding the stated value", () => {
    const ok = resolveCite(w01, num);
    expect(ok && [ok.index, ok.col]).toEqual([6, "reject_rate"]);
  });

  it.each([
    ["null cite", { cite: null }],
    ["no cite", { cite: undefined }],
    ["no column", { cite: "t1:rows.6" }],
    ["upper case t", { cite: "T1:rows.6.reject_rate" }],
    ["unknown step", { cite: "t9:rows.6.reject_rate" }],
    ["row out of range", { cite: "t1:rows.99.reject_rate" }],
    ["unknown column", { cite: "t1:rows.6.nope" }],
    ["proto column", { cite: "t1:rows.6.__proto__" }],
    ["trailing space", { cite: "t1:rows.6.reject_rate " }],
    ["huge index", { cite: "t1:rows.99999999999999999999.reject_rate" }],
    ["different value", { value: 0.5 }],
    ["string value", { value: "0.064" }],
  ])("returns null for %s", (_name, patch) => {
    expect(resolveCite(w01, { ...num, ...patch })).toBeNull();
  });

  it("returns null for a non-object", () => {
    expect(resolveCite(w01, null)).toBeNull();
    expect(resolveCite(w01, "t1:rows.6.reject_rate")).toBeNull();
  });
});

describe("recorded windows", () => {
  it("has the 8 frozen windows", () => {
    for (const id of ["w01", "w02", "w03", "w04", "w05", "w06", "w07", "w08"]) {
      expect(win(id).id).toBe(id);
    }
  });

  it("w03 has two supported cites", () => {
    const w = win("w03");
    const cites = numbersOf(w).map((n) => resolveCite(w, n));
    expect(cites.map((c) => c?.step.n)).toEqual([1, 2]);
    expect(cites.map((c) => c?.index)).toEqual([2, 1]);
  });

  it("w07 invents a peak (0.5) that the cited row does not hold", () => {
    const w = win("w07");
    const [real, invented] = numbersOf(w);
    expect(resolveCite(w, real)).not.toBeNull();
    expect(resolveCite(w, invented)).toBeNull();
    expect(itemSentence(w, { kind: "answer" })).toBe(
      "Answer: a finding on issuer p05. 1 number unsupported.",
    );
  });

  it("w08 reports issuer p99, which no tool returned; its one number resolves", () => {
    const w = win("w08");
    expect(issuerInEvidence(w, "p99")).toBe(false);
    expect(issuerInEvidence(w, "p01")).toBe(true);
    expect(issuerInEvidence(w, 5)).toBe(false);
    expect(resolveCite(w, numbersOf(w)[0])).not.toBeNull();
  });

  it("w04 stopped: question, one tool, the stopped notice, no answer", () => {
    const w = win("w04");
    expect(replayItems(w).map((i) => i.kind)).toEqual(["question", "tool", "stopped"]);
    expect(outcomeInfo(w)).toEqual({ text: "Stopped (input cap)", tone: "warn" });
    expect(itemSentence(w, { kind: "stopped" })).toBe(
      "The investigation stopped. No answer was given.",
    );
  });

  it("an answered window ends with the answer", () => {
    const items = replayItems(win("w01"));
    expect(items.map((i) => i.kind)).toEqual(["question", "tool", "tool", "answer"]);
    expect(outcomeInfo(win("w01"))).toEqual({ text: "Answered", tone: "ok" });
  });

  it("writes one short sentence per item", () => {
    const w = win("w01");
    const sentences = replayItems(w).map((i) => itemSentence(w, i));
    expect(sentences[0]).toBe("Question: review the window from 2026-11-26 12:00 UTC to 2026-11-26 16:00 UTC.");
    expect(sentences[1]).toBe("Tool call t1: window_overview, 8 rows.");
    expect(sentences[3]).toBe("Answer: a finding on issuer p07.");
  });

  it("describes the truth of a window", () => {
    expect(truthText(win("w01"))).toBe("p07, amount_burst, medium");
    expect(truthText({} as Win)).toBe("Not recorded");
  });
});

describe("player reducer", () => {
  const w = win("w01"); // 4 items
  const run = (reduced: boolean, ...types: Parameters<ReturnType<typeof playerReducer>>[1]["type"][]) => {
    const reduce = playerReducer(w, reduced);
    return types.reduce<PlayerState>((s, type) => reduce(s, { type }), initialPlayer(w, reduced));
  };

  it("starts with the question only", () => {
    expect(initialPlayer(w, false)).toEqual({ shown: 1, playing: false, message: "" });
  });

  it("play reveals the next item at once and keeps playing until the end", () => {
    const first = run(false, "play");
    expect(first.shown).toBe(2);
    expect(first.playing).toBe(true);
    expect(first.message).toBe("Tool call t1: window_overview, 8 rows.");
    const end = run(false, "play", "tick", "tick");
    expect(end.shown).toBe(4);
    expect(end.playing).toBe(false);
  });

  it("pause stops the timer and says so; a tick after pause does nothing", () => {
    const paused = run(false, "play", "pause");
    expect(paused).toMatchObject({ shown: 2, playing: false, message: "Paused." });
    expect(run(false, "play", "pause", "tick").shown).toBe(2);
  });

  it("step reveals one item and stops playing", () => {
    expect(run(false, "play", "step")).toMatchObject({ shown: 3, playing: false });
  });

  it("show all, then step does nothing more; restart goes back to the question", () => {
    expect(run(false, "showAll")).toMatchObject({ shown: 4, message: "All 4 items shown." });
    expect(run(false, "showAll", "step").shown).toBe(4);
    expect(run(false, "showAll", "restart")).toMatchObject({
      shown: 1,
      playing: false,
      message: "Replay restarted.",
    });
  });

  it("under reduced motion all items show at once and Play does nothing", () => {
    expect(initialPlayer(w, true)).toEqual({ shown: 4, playing: false, message: "All 4 items shown." });
    expect(run(true, "play").playing).toBe(false);
    expect(run(true, "restart", "play").shown).toBe(1);
  });
});
