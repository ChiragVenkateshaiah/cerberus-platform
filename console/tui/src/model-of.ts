// The model of the session (a local copy of console/web/src/model-of.ts; the terminal client does not
// import from the web client). No JSX here, so bun test can import it.
import type { ConsoleState } from "console-client-core";

type Listed = ConsoleState["session"]["models"][number];

/** The model of the session. Before a session, the only listed model (if there is one). */
export function modelOf(state: ConsoleState): Listed | undefined {
  const models = state.session.models;
  if (state.session.model !== null) return models.find((m) => m.id === state.session.model);
  return models.length === 1 ? models[0] : undefined;
}
