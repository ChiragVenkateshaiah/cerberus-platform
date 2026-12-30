// The event reducer: a pure function from (state, action) to the next state. It never mutates
// its input. Model and tool text is data: it is stored as the server sent it and never parsed,
// rendered as markup or run. The UI shows it as plain text.
import type { EvidenceRef, HistoryPage, ModelList, SessionSummary, StreamEvent } from "./api-schema.gen";
import { MAX_PAGE, MAX_SESSIONS } from "./api";
import { compactionText } from "./meters";
import { type ShownRef, shownRefs } from "./refs";
import { clean } from "./sanitize";

export type Status = "idle" | "running" | "done" | "failed";

/** A listed session, with the key the store reconciles on. */
export type ListedSession = SessionSummary & { key: string };
/** One stored item of a history page, with a key for the store. */
export type HistoryItem = HistoryPage["items"][number] & { key: string };

export interface HistoryView {
  sessionId: string;
  total: number;
  offset: number;
  items: HistoryItem[];
}

export interface TimelineEntry {
  key: string; // turn:seq, unique per event; a replayed event is not added twice
  kind: "user" | "started" | "context" | "compaction" | "tool_call" | "tool_result" | "answer" | "failed";
  turn: number;
  seq: number;
  text: string;
  name?: string;
  callId?: string;
  ok?: boolean;
  truncated?: boolean;
  arguments?: Record<string, string>;
  /** On a tool_call: the clock reading when this client saw the call, or undefined. Client time only. */
  startedAt?: number;
  /** On a tool_result: the gap in ms from the matching call as this client saw it, or undefined (no call seen). */
  ms?: number;
  /** On a user entry: the evidence refs the server accepted with the turn, if any. Text only (card 21.20f). */
  refs?: ShownRef[];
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
  /** The server sends a model-call count per turn. Token counts are estimates (ADR 0039 D4). */
  context: {
    lastTurnModelCalls: number;
    modelCalls: number;
    toolResults: number;
    truncatedResults: number;
    /** Estimated input tokens of the latest model call of the current turn, or null. */
    lastInputTokens: number | null;
    /** The input limit the server reports with each estimate, or null before the first call. */
    limitTokens: number | null;
  };
  /** The sessions of the last list request. */
  sessions: ListedSession[];
  /** The last history page read, or null. */
  history: HistoryView | null;
  errors: ErrorEntry[];
}

export type Action =
  | { type: "models/loaded"; models: ModelList["models"] }
  | { type: "session/created"; id: string; model: string }
  | { type: "session/opened"; id: string; model: string; turn: number }
  // The id of the session the turn was sent to. A turn of another session is dropped, as a stream event is.
  // The refs are those of the turn-accepted reply. They are optional: a turn with no refs has none.
  | { type: "turn/submitted"; turn: number; text: string; sessionId?: string; refs?: readonly EvidenceRef[] }
  | { type: "session/cleared" }
  // Events carry no session id. Pass the id of the stream, so that a late event of an old
  // session is dropped and cannot take the place of a new event with the same seq.
  | { type: "stream/event"; event: StreamEvent; sessionId?: string }
  | { type: "stream/malformed"; reason: string }
  | { type: "api/error"; code: string; text: string }
  | { type: "sessions/loaded"; sessions: SessionSummary[] }
  | { type: "history/loaded"; page: HistoryPage }
  | { type: "session/deleted"; id: string }
  // Drops the error and note rows of the store. A successful sidebar jump uses it, so no old row stays (ADR 0050 D5).
  | { type: "errors/cleared" };

/** Bounds for a server that sends without end. The oldest entry is dropped first. */
export const MAX_TIMELINE = 1000;
export const MAX_ERRORS = 100;
/** The longest run time shown for a tool call, in ms. A longer gap is clamped to this value (card 21.20d). */
export const MAX_TOOL_MS = 3_600_000;

/** The refs of a history item as text, or no key when the item has no refs field. */
function refsPatch(item: object): { refs?: ShownRef[] } {
  return "refs" in item ? { refs: shownRefs((item as { refs?: unknown }).refs) } : {};
}

/** A clock reading, or undefined when the clock gives no finite number. */
function clockValue(clock: () => number): number | undefined {
  let now: number;
  try {
    now = clock();
  } catch (error) {
    // A clock that throws gives no time. Only Error objects are handled here; anything else is not ours to hide.
    if (error instanceof Error) return undefined;
    throw error;
  }
  return Number.isFinite(now) ? now : undefined;
}

/** The gap in ms, clamped to 0..MAX_TOOL_MS and rounded. Undefined when either time is missing. */
function toolGap(now: number | undefined, startedAt: number | undefined): number | undefined {
  if (now === undefined || startedAt === undefined) return undefined;
  return Math.min(MAX_TOOL_MS, Math.max(0, Math.round(now - startedAt)));
}

export function initialState(): ConsoleState {
  return {
    session: { id: null, model: null, models: [], status: "idle", turn: 0 },
    timeline: [],
    tools: [],
    context: {
      lastTurnModelCalls: 0,
      modelCalls: 0,
      toolResults: 0,
      truncatedResults: 0,
      lastInputTokens: null,
      limitTokens: null,
    },
    sessions: [],
    history: null,
    errors: [],
  };
}

function addError(state: ConsoleState, source: ErrorEntry["source"], code: string, text: string): ConsoleState {
  const last = state.errors.at(-1);
  const entry: ErrorEntry = { key: `e${last === undefined ? 1 : Number(last.key.slice(1)) + 1}`, source, code, text };
  return { ...state, errors: [...state.errors, entry].slice(-MAX_ERRORS) };
}

/** Insert in seq order (seq rises with the turn and the position), then apply the bound. */
function place<T extends { seq: number }>(list: T[], entry: T): T[] {
  let at = list.length;
  while (at > 0 && list[at - 1].seq > entry.seq) at--;
  return [...list.slice(0, at), entry, ...list.slice(at)].slice(-MAX_TIMELINE);
}

function applyEvent(state: ConsoleState, event: StreamEvent, clock: () => number): ConsoleState {
  const key = `${event.turn}:${event.seq}`;
  if (state.timeline.some((entry) => entry.key === key)) return state; // a replay of a known event
  const oldest = state.timeline[0];
  if (state.timeline.length >= MAX_TIMELINE && oldest !== undefined && event.seq < oldest.seq) return state;
  const base = { key, turn: event.turn, seq: event.seq, text: "" };
  // A late event of an older turn joins the timeline and changes nothing about the session.
  const current = event.turn >= state.session.turn;
  const ended = event.turn === state.session.turn && (state.session.status === "done" || state.session.status === "failed");
  const session = (patch: Partial<ConsoleState["session"]>) =>
    current ? { ...state.session, turn: event.turn, ...patch } : state.session;
  switch (event.type) {
    case "turn_started":
      return {
        ...state,
        // A new turn has no estimate yet: the last one belongs to the turn before.
        context: event.turn > state.session.turn ? { ...state.context, lastInputTokens: null } : state.context,
        session: session({ status: ended ? state.session.status : "running", model: event.model }),
        timeline: place(state.timeline, { ...base, kind: "started", text: event.model }),
      };
    case "tool_call":
      return {
        ...state,
        timeline: place(state.timeline, {
          ...base,
          kind: "tool_call",
          name: event.name,
          callId: event.call_id,
          arguments: { ...event.arguments },
          startedAt: clockValue(clock),
        }),
      };
    case "tool_result": {
      // The call is the newest tool_call entry with this callId that this client has seen with a time.
      const call = state.timeline.findLast(
        (entry) => entry.kind === "tool_call" && entry.callId === event.call_id && entry.startedAt !== undefined,
      );
      const ms = toolGap(clockValue(clock), call?.startedAt);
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
        timeline: place(state.timeline, {
          ...base,
          kind: "tool_result",
          text: event.text,
          name: event.name,
          callId: event.call_id,
          ok: event.ok,
          truncated: event.truncated,
          ms,
        }),
        tools: place(state.tools, tool),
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
        session: session({ status: "done" }),
        timeline: place(state.timeline, { ...base, kind: "answer", text: event.text }),
        context: {
          ...state.context,
          lastTurnModelCalls: current ? event.model_calls : state.context.lastTurnModelCalls,
          modelCalls: state.context.modelCalls + event.model_calls,
        },
      };
    case "context":
      return {
        ...state,
        timeline: place(state.timeline, {
          ...base,
          kind: "context",
          text: `estimate: ${event.input_tokens} of ${event.limit_tokens} input tokens`,
        }),
        context: {
          ...state.context,
          lastInputTokens: current ? event.input_tokens : state.context.lastInputTokens,
          limitTokens: event.limit_tokens,
        },
      };
    case "compaction":
      // The server dropped older outputs to fit this call. The marker is a line of the timeline only.
      return {
        ...state,
        timeline: place(state.timeline, { ...base, kind: "compaction", text: compactionText(event.dropped) }),
      };
    case "turn_failed": {
      const next: ConsoleState = {
        ...state,
        session: session({ status: "failed" }),
        timeline: place(state.timeline, { ...base, kind: "failed", text: event.text }),
      };
      // A cancel is what the user asked for, so it is not an error.
      return event.reason === "cancelled" ? next : addError(next, "turn", event.reason, event.text);
    }
    default:
      // An event type this build does not know changes nothing. The check keeps the switch complete.
      event satisfies never;
      return state;
  }
}

/** The reducer. The clock gives the time of a tool event; tests pass a fixed one. The store uses Date.now. */
export function reduce(state: ConsoleState, action: Action, clock: () => number = Date.now): ConsoleState {
  switch (action.type) {
    case "models/loaded":
      // Copies: the store writes into the objects it holds, never into the caller's.
      return { ...state, session: { ...state.session, models: action.models.map((m) => ({ ...m })) } };
    case "session/created":
      return {
        ...initialState(),
        session: { id: action.id, model: action.model, models: state.session.models, status: "idle", turn: 0 },
        sessions: state.sessions,
        errors: state.errors,
      };
    case "session/opened":
      // An existing session keeps its turn count, so the next turn number continues from it.
      return {
        ...initialState(),
        session: { id: action.id, model: action.model, models: state.session.models, status: "idle", turn: action.turn },
        sessions: state.sessions,
        errors: state.errors,
      };
    case "turn/submitted": {
      if (action.sessionId !== undefined && action.sessionId !== state.session.id) return state;
      // The user's text is cleaned like the output sanitiser does. Its key is unique per turn, as for server events.
      const key = `${action.turn}:${action.turn * 100}`;
      if (state.timeline.some((entry) => entry.key === key)) return state;
      const refs = shownRefs(action.refs);
      const entry: TimelineEntry = {
        key,
        kind: "user",
        turn: action.turn,
        seq: action.turn * 100,
        text: clean(action.text),
        ...(refs.length > 0 ? { refs } : {}),
      };
      return { ...state, timeline: place(state.timeline, entry) };
    }
    case "session/cleared":
      return {
        ...initialState(),
        session: { ...initialState().session, models: state.session.models },
        sessions: state.sessions,
        errors: state.errors,
      };
    case "stream/event":
      if (action.sessionId !== undefined && action.sessionId !== state.session.id) return state;
      return applyEvent(state, action.event, clock);
    case "stream/malformed":
      return addError(state, "stream", "malformed", action.reason);
    case "api/error":
      return addError(state, "api", action.code, action.text);
    case "sessions/loaded":
      return {
        ...state,
        sessions: action.sessions.slice(0, MAX_SESSIONS).map((s) => ({ ...s, key: s.session_id })),
      };
    case "history/loaded":
      return {
        ...state,
        history: {
          sessionId: action.page.session_id,
          total: action.page.total,
          offset: action.page.offset,
          // A history item keeps its refs as text, the same as a submitted turn (card 21.20f).
          items: action.page.items
            .slice(0, MAX_PAGE)
            .map((item, i) => ({ ...item, ...refsPatch(item), key: `h${action.page.offset + i}` })),
        },
      };
    case "session/deleted": {
      const current = state.session.id === action.id;
      return {
        ...state,
        sessions: state.sessions.filter((s) => s.session_id !== action.id),
        history: state.history?.sessionId === action.id ? null : state.history,
        session: current ? { ...initialState().session, models: state.session.models } : state.session,
        timeline: current ? [] : state.timeline,
        tools: current ? [] : state.tools,
        context: current ? initialState().context : state.context,
      };
    }
    case "errors/cleared":
      return { ...state, errors: [] };
  }
}
