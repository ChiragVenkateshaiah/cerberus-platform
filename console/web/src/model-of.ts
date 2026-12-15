// The model of the session and the fake-model banner trigger (ADR 0040 D2). No JSX here, so bun test can import it.
import type { ConsoleState } from "console-client-core";

/** The eval_status of a model that is not a real model. Source: FakeAdapter in console/cerberus_investigator/adapter.py. */
export const NOT_A_MODEL = "not-a-model";

type Listed = ConsoleState["session"]["models"][number];

/** The model of the session. Before a session, the only listed model (if there is one). */
export function modelOf(state: ConsoleState): Listed | undefined {
  const models = state.session.models;
  if (state.session.model !== null) return models.find((m) => m.id === state.session.model);
  return models.length === 1 ? models[0] : undefined;
}

/** True when the model of the session is a fake model. The banner shows only then. */
export function showsFakeBanner(state: ConsoleState): boolean {
  return modelOf(state)?.eval_status === NOT_A_MODEL;
}
