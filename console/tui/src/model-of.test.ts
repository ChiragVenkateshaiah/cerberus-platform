// The model of the session in the terminal client (a copy of the web rule, card 21.20a).
import { expect, test } from "bun:test";
import { createConsoleStore } from "console-client-core";
import { modelOf } from "./model-of";

const MODEL = { id: "m-a", label: "Model A", eval_status: "fixture ok" };

test("the model of a session is the listed model with its id", () => {
  const store = createConsoleStore();
  store.dispatch({ type: "models/loaded", models: [MODEL, { ...MODEL, id: "m-b", label: "Model B" }] });
  store.dispatch({ type: "session/opened", id: "0".repeat(32), model: "m-b", turn: 0 });
  expect(modelOf(store.state)?.label).toBe("Model B");
});

test("before a session, the only listed model is the model; with two, there is none", () => {
  const store = createConsoleStore();
  store.dispatch({ type: "models/loaded", models: [MODEL] });
  expect(modelOf(store.state)?.label).toBe("Model A");
  store.dispatch({ type: "models/loaded", models: [MODEL, { ...MODEL, id: "m-b" }] });
  expect(modelOf(store.state)).toBeUndefined();
});

test("an id the list does not hold has no label, so the footer shows the raw id", () => {
  const store = createConsoleStore();
  store.dispatch({ type: "models/loaded", models: [MODEL] });
  store.dispatch({ type: "session/opened", id: "0".repeat(32), model: "unknown-id", turn: 0 });
  expect(modelOf(store.state)).toBeUndefined();
});
