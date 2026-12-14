// The event reducer: a pure function from (state, action) to the next state. It never mutates
// its input. Model and tool text is data: it is stored as the server sent it and never parsed,
// rendered as markup or run. The UI shows it as plain text.
import type { ModelList, StreamEvent } from "./api-schema.gen";

export type Status = "idle" | "running" | "done" | "failed";

export interface TimelineEntry {
  key: string; // turn:seq, unique per event; a replayed event is not added twice
  kind: "started" | "tool_call" | "tool_result" | "answer" | "failed";
  turn: number;
  seq: number;
  text: string;
  name?: string;
  callId?: string;
  ok?: boolean;
  truncated?: boolean;
  arguments?: Record<string, string>;
}

export interface ToolEntry {
  key: string;
  turn: number;
  seq: number;
  callId: string;
  name: string;
  ok: boolean;
  text: string;
  truncated: boolean;
}

export interface ErrorEntry {
  key: string;
  source: "api" | "stream" | "turn";
  code: string;
  text: string;
}

export interface ConsoleState {
  session: {
    id: string | null;
    model: string | null;
    models: ModelList["models"];
    status: Status;
    turn: number;
  };
  timeline: TimelineEntry[];
  tools: ToolEntry[];
  /** The server sends a model-call count per turn, and no token count. */
  context: {
    lastTurnModelCalls: number;
    modelCalls: number;
    toolResults: number;
    truncatedResults: number;
  };
  errors: ErrorEntry[];
}

export type Action =
  | { type: "models/loaded"; models: ModelList["models"] }
  | { type: "session/created"; id: string; model: string }
  | { type: "session/cleared" }
  | { type: "stream/event"; event: StreamEvent }
  | { type: "stream/malformed"; reason: string }
  | { type: "api/error"; code: string; text: string };

export function initialState(): ConsoleState {
  return {
    session: { id: null, model: null, models: [], status: "idle", turn: 0 },
    timeline: [],
    tools: [],
    context: { lastTurnModelCalls: 0, modelCalls: 0, toolResults: 0, truncatedResults: 0 },
    errors: [],
  };
}

function addError(state: ConsoleState, source: ErrorEntry["source"], code: string, text: string): ConsoleState {
  const entry: ErrorEntry = { key: `e${state.errors.length + 1}`, source, code, text };
  return { ...state, errors: [...state.errors, entry] };
}

function applyEvent(state: ConsoleState, event: StreamEvent): ConsoleState {
  const key = `${event.turn}:${event.seq}`;
  if (state.timeline.some((entry) => entry.key === key)) return state; // a replay of a known event
  const base = { key, turn: event.turn, seq: event.seq, text: "" };
  switch (event.type) {
    case "turn_started":
      return {
        ...state,
        session: { ...state.session, status: "running", turn: event.turn, model: event.model },
        timeline: [...state.timeline, { ...base, kind: "started", text: event.model }],
      };
    case "tool_call":
      return {
        ...state,
        timeline: [
          ...state.timeline,
          { ...base, kind: "tool_call", name: event.name, callId: event.call_id, arguments: { ...event.arguments } },
        ],
      };
    case "tool_result": {
      const tool: ToolEntry = {
        key,
        turn: event.turn,
        seq: event.seq,
        callId: event.call_id,
        name: event.name,
        ok: event.ok,
        text: event.text,
        truncated: event.truncated,
      };
      return {
        ...state,
        timeline: [
          ...state.timeline,
          { ...base, kind: "tool_result", text: event.text, name: event.name, callId: event.call_id, ok: event.ok, truncated: event.truncated },
        ],
        tools: [...state.tools, tool],
        context: {
          ...state.context,
          toolResults: state.context.toolResults + 1,
          truncatedResults: state.context.truncatedResults + (event.truncated ? 1 : 0),
        },
      };
    }
    case "turn_done":
      return {
        ...state,
        session: { ...state.session, status: "done" },
        timeline: [...state.timeline, { ...base, kind: "answer", text: event.text }],
        context: {
          ...state.context,
          lastTurnModelCalls: event.model_calls,
          modelCalls: state.context.modelCalls + event.model_calls,
        },
      };
    case "turn_failed": {
      const next: ConsoleState = {
        ...state,
        session: { ...state.session, status: "failed" },
        timeline: [...state.timeline, { ...base, kind: "failed", text: event.text }],
      };
      return addError(next, "turn", event.reason, event.text);
    }
  }
}

export function reduce(state: ConsoleState, action: Action): ConsoleState {
  switch (action.type) {
    case "models/loaded":
      return { ...state, session: { ...state.session, models: action.models } };
    case "session/created":
      return {
        ...initialState(),
        session: { id: action.id, model: action.model, models: state.session.models, status: "idle", turn: 0 },
        errors: state.errors,
      };
    case "session/cleared":
      return { ...initialState(), session: { ...initialState().session, models: state.session.models }, errors: state.errors };
    case "stream/event":
      return applyEvent(state, action.event);
    case "stream/malformed":
      return addError(state, "stream", "malformed", action.reason);
    case "api/error":
      return addError(state, "api", action.code, action.text);
  }
}
