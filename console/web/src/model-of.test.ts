// The model of the session and the fake-model banner trigger (ADR 0040 D2). Pure functions, no DOM.
import { expect, test } from "bun:test";
import { type ConsoleState, initialState } from "console-client-core";
import { modelOf, NOT_A_MODEL, showsFakeBanner } from "./model-of";

type Listed = ConsoleState["session"]["models"][number];

const FAKE: Listed = { id: "fake", label: "Fake", eval_status: NOT_A_MODEL };
const REAL: Listed = { id: "real-1", label: "Real", eval_status: "passed" };

/** A store state with the listed models and an optional session model (null: no session). */
function stateWith(models: Listed[], model: string | null): ConsoleState {
  const base = initialState();
  return {
    ...base,
    session: { ...base.session, models, model, id: model === null ? null : "0".repeat(32) },
  };
}

test("no session and one listed model: that model is the model of the session", () => {
  const state = stateWith([FAKE], null);
  expect(modelOf(state)).toEqual(FAKE);
  expect(showsFakeBanner(state)).toBe(true);
});

test("no session and two listed models: there is no model of the session", () => {
  const state = stateWith([FAKE, REAL], null);
  expect(modelOf(state)).toBeUndefined();
  expect(showsFakeBanner(state)).toBe(false);
});

test("no session and no listed model: there is no model of the session", () => {
  const state = stateWith([], null);
  expect(modelOf(state)).toBeUndefined();
  expect(showsFakeBanner(state)).toBe(false);
});

test("a session model that is not in the list: there is no model of the session", () => {
  const state = stateWith([FAKE], "unlisted");
  expect(modelOf(state)).toBeUndefined();
  expect(showsFakeBanner(state)).toBe(false);
});

test("a session model in the list: that listed model is used", () => {
  const state = stateWith([REAL, FAKE], "fake");
  expect(modelOf(state)).toEqual(FAKE);
  expect(showsFakeBanner(state)).toBe(true);
});

test("the banner shows only for eval_status not-a-model", () => {
  expect(showsFakeBanner(stateWith([REAL], "real-1"))).toBe(false);
  expect(showsFakeBanner(stateWith([{ ...FAKE, eval_status: "not-a-model " }], "fake"))).toBe(false);
  expect(showsFakeBanner(stateWith([{ ...FAKE, eval_status: "NOT-A-MODEL" }], "fake"))).toBe(false);
  expect(showsFakeBanner(stateWith([{ ...FAKE, eval_status: "" }], "fake"))).toBe(false);
  expect(showsFakeBanner(stateWith([{ ...FAKE, eval_status: "not-a-model" }], "fake"))).toBe(true);
});

test("an id the list does not hold has no label: the status shows the raw id", () => {
  const state = stateWith([REAL], "unknown-id");
  expect(modelOf(state)).toBeUndefined();
  expect(modelOf(state)?.label ?? state.session.model ?? "none").toBe("unknown-id");
});
