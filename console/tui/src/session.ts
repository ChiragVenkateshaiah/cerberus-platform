// The session controller of the terminal client. It drives the API client and the client-core
// store: it creates a session, sends a turn, follows the event stream and cancels the turn.
// It never shows the server text of an error; each error code has its own fixed text.
import { createEventBatcher } from "./event-batch";
import {
  ApiError,
  ConfigError,
  InputError,
  NetworkError,
  ProtocolError,
  type Api,
  type ErrorCode,
  type StreamEvent,
  createConsoleStore,
} from "console-client-core";

export type ConsoleStore = ReturnType<typeof createConsoleStore>;

export const TOKEN_REFUSED = "Token refused. Another server may have replaced it. Restart one server.";
export const TURN_BUSY = "A turn is already running.";
export const STREAM_STOPPED =
  "The event stream stopped before the turn ended. No retries are left. The turn may still run. Press Escape to cancel it.";
export const STREAM_BUSY = "The stream is busy. The turn may still run. Press Escape to cancel it.";
export const REQUEST_FAILED = "The request failed.";

/** The fixed text for each error code the server sends. The server text is never shown. */
const CODE_TEXT: Record<ErrorCode, string> = {
  refused: "The server refused the request.",
  unauthorized: TOKEN_REFUSED,
  forbidden: "The server refused access.",
  not_found: "The session was not found.",
  method_not_allowed: "That method is not allowed.",
  busy: "A turn or a stream is already running.",
  bad_ref: "An evidence reference could not be resolved. Nothing was sent.",
  not_running: "No turn is running.",
  session_ended: "This session has used all of its model calls.",
  session_limit: "There are too many sessions.",
  too_large: "The request is too large.",
  media_type: "The request type was refused.",
  unavailable: "The server is not available right now.",
  item_unknown: "That item is not in the list.",
  item_changed: "The item changed. Reload the list.",
  note_refused: "The note is over 200 characters or has control characters.",
  marks_busy: "A mark is being written.",
  log_unusable: "The decision log is not usable. Move the file and restart.",
  log_full: "The decision log is full. Move the file and restart.",
  rate_limited: "Too many marks. Wait a minute.",
  unexpected: "The server sent an unexpected reply.",
  unknown: "The server sent an unknown error.",
};

export interface SessionOptions {
  api: Api;
  store: ConsoleStore;
  /** The model for a new session and a turn. Undefined uses the server default. */
  model?: string;
  /** Reconnects in a row without a new event. Default 3. */
  maxRetries?: number;
  /** The wait before a reconnect, in milliseconds. Default 500. */
  retryDelayMs?: number;
  /** Injected for tests. The default waits with a timer. */
  sleep?: (ms: number) => Promise<void>;
}

export interface ConsoleSession {
  /** True from the start of a send until the turn ends. */
  readonly running: boolean;
  /**
   * Send one message. A send while a turn runs is refused. Errors go to the store.
   * onAccept runs once the server accepts the turn. A refused send never calls it.
   */
  send(text: string, onAccept?: () => void): Promise<void>;
  /** Cancel the running turn by its number. A turn that already ended is not an error. */
  cancel(): Promise<void>;
  /** Set the model for the next new session and the next turn. A turn already sent keeps its model. */
  setModel(model: string): void;
}

function isEnd(event: StreamEvent): boolean {
  return event.type === "turn_done" || event.type === "turn_failed";
}

function codeOf(error: unknown): string {
  if (error instanceof ApiError) return error.status === 401 ? "unauthorized" : error.code;
  if (error instanceof NetworkError) return "network";
  if (error instanceof ProtocolError) return "protocol";
  if (error instanceof InputError) return "input";
  if (error instanceof ConfigError) return "config";
  return "unknown";
}

function textOf(error: unknown): string {
  if (error instanceof ApiError) return error.status === 401 ? TOKEN_REFUSED : CODE_TEXT[error.code];
  // The messages of these classes are fixed text in client-core (errors.ts).
  if (error instanceof NetworkError || error instanceof ProtocolError) return error.message;
  if (error instanceof InputError || error instanceof ConfigError) return error.message;
  return REQUEST_FAILED;
}

/** The code and the fixed text to show for an error. The server text is never used. */
export function failureOf(error: unknown): { code: string; text: string } {
  return { code: codeOf(error), text: textOf(error) };
}

export function createConsoleSession(options: SessionOptions): ConsoleSession {
  const { api, store } = options;
  // Stream events are applied in batches (event-batch.ts). Other actions keep their order.
  const batch = createEventBatcher(store);
  const maxRetries = options.maxRetries ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 500;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let running = false;
  // The turn in progress and its session, or null. Set only after the server accepts the turn.
  // Cancel drops it when the screen shows another session (/new or an opened session).
  let activeTurn: { sessionId: string; turn: number } | null = null;
  // The model for the next session and turn. The caller changes it with setModel.
  let model = options.model;

  function report(error: unknown): void {
    batch.dispatch({ type: "api/error", ...failureOf(error) });
  }

  async function ensureSession(): Promise<string> {
    const current = store.state.session.id;
    if (current !== null) return current;
    const created = await api.createSession(model);
    batch.dispatch({ type: "session/created", id: created.session_id, model: created.model });
    // The create worked, so an old connection problem of this tab is no longer current (ADR 0050 D4).
    batch.dispatch({ type: "errors/cleared" });
    return created.session_id;
  }

  // Follow the stream of one turn. A stream that closes before the turn ends is reopened from the
  // last event id. Each reconnect that brings no new event uses one of the bounded retries.
  // Returns true when the turn may still run on the server, so Escape can still cancel it.
  async function follow(sessionId: string, turn: number): Promise<boolean> {
    let lastSeq = 0;
    let retries = 0;
    for (;;) {
      let ended = false;
      let progressed = false;
      try {
        await api.streamEvents(
          sessionId,
          {
            onEvent(event) {
              if (event.seq > lastSeq) {
                lastSeq = event.seq;
                progressed = true;
              }
              batch.dispatch({ type: "stream/event", event, sessionId });
              if (event.turn === turn && isEnd(event)) ended = true;
            },
            onMalformed(reason) {
              batch.dispatch({ type: "stream/malformed", reason });
            },
          },
          lastSeq > 0 ? { lastEventId: lastSeq } : {},
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && error.code === "busy") {
          batch.dispatch({ type: "api/error", code: "busy", text: STREAM_BUSY });
          return true;
        }
        if (!(error instanceof NetworkError)) {
          report(error);
          return false;
        }
      }
      if (ended) return false;
      if (progressed) retries = 0;
      if (retries >= maxRetries) {
        batch.dispatch({ type: "api/error", code: "stream", text: STREAM_STOPPED });
        return true;
      }
      retries += 1;
      await sleep(retryDelayMs);
    }
  }

  async function send(text: string, onAccept?: () => void): Promise<void> {
    if (running) {
      batch.dispatch({ type: "api/error", code: "busy", text: TURN_BUSY });
      return;
    }
    running = true;
    let accepted = false;
    let mayRun = false;
    try {
      const sessionId = await ensureSession();
      const turn = await api.createTurn(sessionId, text, model);
      accepted = true;
      activeTurn = { sessionId, turn: turn.turn };
      // The refs are the ones the server accepted with the turn. They show as chips under the user text (card 21.20f).
      batch.dispatch({ type: "turn/submitted", turn: turn.turn, text, sessionId, refs: turn.refs });
      // The turn started, so an old connection problem of this tab is no longer current (ADR 0050 D4).
      batch.dispatch({ type: "errors/cleared" });
      onAccept?.();
      mayRun = await follow(sessionId, turn.turn);
    } catch (error) {
      report(error);
    } finally {
      // The turn is over for the caller: its queued stream events reach the store before the send returns.
      batch.flush();
      // The turn number stays while the server may still run it, so Escape can cancel it.
      // A refused send does not clear the number of an earlier turn that may still run.
      if (accepted && !mayRun) activeTurn = null;
      running = false;
    }
  }

  async function cancel(): Promise<void> {
    const running = activeTurn;
    if (running === null) return;
    // The screen shows another session (/new or an opened session): drop the turn, do not cancel it.
    if (running.sessionId !== store.state.session.id) {
      activeTurn = null;
      return;
    }
    try {
      await api.cancelTurn(running.sessionId, running.turn);
    } catch (error) {
      if (error instanceof ApiError && error.code === "not_running") return;
      report(error);
    }
  }

  return {
    get running() {
      return running;
    },
    send,
    cancel,
    setModel(next: string) {
      model = next;
    },
  };
}
