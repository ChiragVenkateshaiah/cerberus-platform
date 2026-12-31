import {
  OPERATIONS,
  SCHEMAS,
  type CancelAccepted,
  type DecisionAccepted,
  type DecisionRequest,
  type Deleted,
  type AwsView,
  type ErrorBody,
  type FindingsList,
  type HistoryPage,
  type ModelList,
  type PolicyView,
  type RulesView,
  type RunView,
  type SessionCreated,
  type SessionList,
  type StreamEvent,
  type TurnAccepted,
} from "./api-schema.gen";
import { ApiError, ConfigError, ERROR_CODES, type ErrorCode, InputError, NetworkError, ProtocolError } from "./errors";
import { decodeFrame } from "./events";
import { LIVE_NEEDS_CONFIRM_TEXT, liveReadPolicy } from "./live-policy";
import { MARK_INVALID_TEXT } from "./mark-text";
import { clean } from "./sanitize";
import { SseParser } from "./sse";
import { violation } from "./validate";

/** ADR 0039 D3: the one header that carries the token. Never a query string. */
export const TOKEN_HEADER = "X-Cerberus-Token";
/** ADR 0039 D2: at most 4096 bytes of UTF-8 in one message. */
export const MAX_MESSAGE_BYTES = 4096;
const MODEL_MAX = 64;
/** ADR 0039 D2 bounds of the list and history pages. The server refuses anything outside them. */
export const MAX_PAGE = 50;
/** The session list holds 1 to 100 rows (server limit, card 21.20a). */
export const MAX_SESSIONS = 100;
const MAX_OFFSET = 100000;
const SESSION_ID = /^[0-9a-f]{32}$/;
/** ADR 0041 D3: the AWS views. `status` is live (one read, with confirm); `runs` and `cost` are recorded. */
export const AWS_COMMANDS = ["status", "runs", "cost"] as const;
const SEQ = /^[0-9]{1,9}$/;
// The server binds 127.0.0.1 only (ADR 0050 Amendment 2 D13 e). Only the two literal loopback forms
// are accepted, and "localhost" is refused: it may resolve to ::1, where another process can listen.
// The raw text must match this pattern before the URL parser runs, so a form the parser would
// rewrite (127.1, 2130706433, 0x7f.1, 0127.0.0.1) is refused. A trailing slash is allowed.
const LOOPBACK_BASE = /^http:\/\/(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\/?$/;
const MAX_PORT = 65535;
/** The fixed refusal of a base URL. It never echoes the input. */
export const BASE_URL_TEXT = "The base URL must be http://127.0.0.1:<port> or http://[::1]:<port>.";
/** A JSON reply is small. A longer body is dropped, not held in memory. */
export const MAX_REPLY_BYTES = 1024 * 1024;
/** ADR 0046 D7: the house rules text of a reply holds at most 4096 bytes before it is cleaned. */
export const MAX_RULES_TEXT_BYTES = 4096;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** Only http on the literal 127.0.0.1 ("localhost" is refused), with no path. */
  baseUrl: string;
  /** The token from ~/.cerberus/console.token. Held in memory; never printed or put in a URL. */
  token: string;
  fetch?: FetchLike;
}

export interface StreamHandlers {
  onEvent(event: StreamEvent): void;
  /** A frame that failed a check, or an oversize event. The reason is fixed text. */
  onMalformed?(reason: string): void;
}

export interface HistoryOptions {
  /** Items to skip, 0 to 100000. */
  offset?: number;
  /** Items per page, 1 to 50. */
  limit?: number;
  signal?: AbortSignal;
}

export interface Api {
  listModels(signal?: AbortSignal): Promise<ModelList>;
  createSession(model?: string, signal?: AbortSignal): Promise<SessionCreated>;
  createTurn(sessionId: string, message: string, model?: string, signal?: AbortSignal): Promise<TurnAccepted>;
  streamEvents(
    sessionId: string,
    handlers: StreamHandlers,
    options?: { lastEventId?: number; signal?: AbortSignal },
  ): Promise<void>;
  /** Sessions, newest first. `limit` is 1 to 50 (default 20). Text is not included. */
  listSessions(limit?: number, signal?: AbortSignal): Promise<SessionList>;
  /** The steps of one session (card 21.20n): kind, name, status, stop reason, tokens and time. Aggregates only. */
  getRun(sessionId: string, signal?: AbortSignal): Promise<RunView>;
  /** The findings and the run reviews, read only: the status as recorded. No call changes a finding. */
  getFindings(signal?: AbortSignal): Promise<FindingsList>;
  /** The read-only tool policy (card 21.20s): the tools, the gated functions and the limits. Fixed text; no call changes it. */
  getPolicy(signal?: AbortSignal): Promise<PolicyView>;
  /** The house rules file as read now, and the hash and label of the session asked about (ADR 0046 D7). Read only. The text is cleaned. Without --house-rules the server answers not_found. */
  getRules(sessionId?: string, signal?: AbortSignal): Promise<RulesView>;
  /** One page of a stored session. Its text is masked by the server. */
  getHistory(sessionId: string, options?: HistoryOptions): Promise<HistoryPage>;
  /** Stop the running turn `turn`. The turn then ends on the stream with turn_failed (cancelled). Another turn is refused (409). */
  cancelTurn(sessionId: string, turn: number, signal?: AbortSignal): Promise<CancelAccepted>;
  /** Delete the session file. The server refuses while a turn or a stream runs. */
  deleteSession(sessionId: string, signal?: AbortSignal): Promise<Deleted>;
  /** One AWS view (ADR 0041 D3). Only status is live: it needs `confirm` true, and no request is sent without it. */
  aws(command: (typeof AWS_COMMANDS)[number], confirm?: boolean, signal?: AbortSignal): Promise<AwsView>;
  /** Set, change or withdraw the owner mark of one item (ADR 0045 D4). A mark is a record only. The body is checked first. */
  createDecision(body: DecisionRequest, signal?: AbortSignal): Promise<DecisionAccepted>;
}

function checkToken(token: unknown): string {
  if (typeof token !== "string" || token.length < 32 || !/^[\x21-\x7e]+$/.test(token)) {
    throw new ConfigError("The token is not valid.");
  }
  return token;
}

/**
 * The origin of a loopback base URL (ADR 0050 Amendment 2 D13 e). The raw text is matched first, then the
 * port is checked, then the URL parser builds the origin. Any other text is refused with BASE_URL_TEXT.
 */
export function checkBaseUrl(baseUrl: unknown): string {
  if (typeof baseUrl !== "string") throw new ConfigError(BASE_URL_TEXT);
  const match = LOOPBACK_BASE.exec(baseUrl);
  if (match === null || Number(match[2]) > MAX_PORT) throw new ConfigError(BASE_URL_TEXT);
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConfigError(BASE_URL_TEXT);
  }
  return url.origin;
}

function checkSession(id: unknown): string {
  if (typeof id !== "string" || !SESSION_ID.test(id)) throw new InputError("The session id is not valid.");
  return id;
}

function checkMessage(message: unknown): string {
  if (typeof message !== "string") throw new InputError("The message must be text.");
  if (LONE_SURROGATE.test(message)) throw new InputError("The message has a broken character.");
  const bytes = new TextEncoder().encode(message).byteLength;
  if (bytes < 1 || bytes > MAX_MESSAGE_BYTES) throw new InputError("The message is empty or too long.");
  return message;
}

function checkInt(value: unknown, low: number, high: number, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw new InputError(`The ${what} is not valid.`);
  }
  return value;
}

function checkModel(model: unknown): string | undefined {
  if (model === undefined) return undefined;
  if (typeof model !== "string" || model.length > MODEL_MAX) throw new InputError("The model is not valid.");
  return model;
}

function apiError(status: number, body: unknown): ApiError {
  if (violation(SCHEMAS.Error, body) === null) {
    const err = body as ErrorBody;
    const code = (ERROR_CODES as readonly string[]).includes(err.error) ? (err.error as ErrorCode) : "unknown";
    return new ApiError(status, code, err.text);
  }
  return new ApiError(status, "unexpected", "");
}

async function readJson(res: Response, signal?: AbortSignal): Promise<unknown> {
  let text = "";
  if (res.body !== null) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_REPLY_BYTES) return undefined; // not a reply of this server
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new NetworkError();
    } finally {
      reader.cancel().catch(() => {});
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createApi(options: ClientOptions): Api {
  const origin = checkBaseUrl(options.baseUrl);
  const token = checkToken(options.token);
  // Bun sends even a loopback request through HTTP_PROXY, with the token header, and NO_PROXY
  // does not stop it. `proxy: false` does. A browser ignores the key.
  const fetchFn: FetchLike =
    options.fetch ?? ((input, init) => fetch(input, { ...init, proxy: false } as RequestInit));

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    [TOKEN_HEADER]: token,
    ...extra,
  });

  async function send(
    init: {
      method: string;
      route: keyof typeof OPERATIONS;
      sessionId?: string;
      command?: string;
      query?: string;
      body?: unknown;
    },
    accept: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    const path =
      OPERATIONS[init.route].path
        .replace("{session_id}", init.sessionId ?? "")
        .replace("{command}", init.command ?? "") + (init.query ?? "");
    const extra: Record<string, string> = { Accept: accept };
    let body: string | undefined;
    if (init.body !== undefined) {
      extra["Content-Type"] = "application/json; charset=utf-8";
      body = JSON.stringify(init.body);
    }
    try {
      return await fetchFn(origin + path, {
        method: init.method,
        headers: headers(extra),
        body,
        credentials: "omit",
        redirect: "error",
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new NetworkError();
    }
  }

  async function json<T>(
    init: Parameters<typeof send>[0],
    expectStatus: number,
    shape: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await send(init, "application/json", signal);
    const body = await readJson(res, signal);
    if (res.status !== expectStatus) {
      if (!res.ok) throw apiError(res.status, body);
      throw new ProtocolError(init.route);
    }
    if (violation(SCHEMAS[shape], body) !== null) throw new ProtocolError(init.route);
    return body as T;
  }

  return {
    async listModels(signal) {
      return json<ModelList>({ method: "GET", route: "listModels" }, 200, "ModelList", signal);
    },

    async createSession(model, signal) {
      const body: { model?: string } = {};
      const chosen = checkModel(model);
      if (chosen !== undefined) body.model = chosen;
      return json<SessionCreated>(
        { method: "POST", route: "createSession", body },
        201,
        "SessionCreated",
        signal,
      );
    },

    async createTurn(sessionId, message, model, signal) {
      const id = checkSession(sessionId);
      const body: { message: string; model?: string } = { message: checkMessage(message) };
      const chosen = checkModel(model);
      if (chosen !== undefined) body.model = chosen;
      if (violation(SCHEMAS.TurnRequest, body) !== null) throw new InputError("The turn is not valid.");
      return json<TurnAccepted>(
        { method: "POST", route: "createTurn", sessionId: id, body },
        202,
        "TurnAccepted",
        signal,
      );
    },

    async listSessions(limit, signal) {
      const query = `?limit=${limit === undefined ? 20 : checkInt(limit, 1, MAX_SESSIONS, "limit")}`;
      return json<SessionList>({ method: "GET", route: "listSessions", query }, 200, "SessionList", signal);
    },

    async getRun(sessionId, signal) {
      const id = checkSession(sessionId);
      return json<RunView>({ method: "GET", route: "getRun", sessionId: id }, 200, "RunView", signal);
    },

    async getFindings(signal) {
      return json<FindingsList>({ method: "GET", route: "listFindings" }, 200, "FindingsList", signal);
    },

    async getPolicy(signal) {
      return json<PolicyView>({ method: "GET", route: "getPolicy" }, 200, "PolicyView", signal);
    },

    async getRules(sessionId, signal) {
      // The session id is checked before any request. Without one, the query is left out.
      const query = sessionId === undefined ? "" : `?session=${checkSession(sessionId)}`;
      const res = await send({ method: "GET", route: "getRules", query }, "application/json", signal);
      const body = await readJson(res, signal);
      if (res.status !== 200) {
        if (!res.ok) throw apiError(res.status, body);
        throw new ProtocolError("getRules");
      }
      const raw = typeof body === "object" && body !== null ? (body as { text?: unknown }).text : undefined;
      if (typeof raw !== "string") throw new ProtocolError("getRules");
      // The text is not checked by the generated pattern: a hostile control character is cleaned, not refused.
      // The other keys are checked with the text left empty (closed keys, enums, the sha256 shape).
      if (violation(SCHEMAS.RulesView, { ...(body as Record<string, unknown>), text: "" }) !== null) {
        throw new ProtocolError("getRules");
      }
      // clean never makes a text longer in bytes, so the raw size is the size of the cleaned text.
      if (new TextEncoder().encode(raw).byteLength > MAX_RULES_TEXT_BYTES) throw new ProtocolError("getRules");
      return { ...(body as RulesView), text: clean(raw) };
    },

    async getHistory(sessionId, options = {}) {
      const id = checkSession(sessionId);
      const offset = checkInt(options.offset ?? 0, 0, MAX_OFFSET, "offset");
      const limit = checkInt(options.limit ?? MAX_PAGE, 1, MAX_PAGE, "limit");
      return json<HistoryPage>(
        { method: "GET", route: "getHistory", sessionId: id, query: `?offset=${offset}&limit=${limit}` },
        200,
        "HistoryPage",
        options.signal,
      );
    },

    async cancelTurn(sessionId, turn, signal) {
      const id = checkSession(sessionId);
      const body = { turn };
      if (violation(SCHEMAS.CancelRequest, body) !== null) throw new InputError("The turn is not valid.");
      return json<CancelAccepted>(
        { method: "POST", route: "cancelTurn", sessionId: id, body },
        202,
        "CancelAccepted",
        signal,
      );
    },

    async deleteSession(sessionId, signal) {
      const id = checkSession(sessionId);
      return json<Deleted>({ method: "POST", route: "deleteSession", sessionId: id, body: {} }, 200, "Deleted", signal);
    },

    async aws(command, confirm = false, signal) {
      // An unknown command throws here. A live view sends no request without confirm (ADR 0039 D4).
      const policy = liveReadPolicy(command);
      if (policy.needsConfirm && confirm !== true) throw new InputError(LIVE_NEEDS_CONFIRM_TEXT);
      if (confirm && !policy.needsConfirm) throw new InputError("Only status takes confirm.");
      const query = confirm ? "?confirm=1" : "";
      return json<AwsView>({ method: "GET", route: "awsView", command, query }, 200, "AwsView", signal);
    },

    async createDecision(body, signal) {
      if (violation(SCHEMAS.DecisionRequest, body) !== null) throw new InputError(MARK_INVALID_TEXT);
      return json<DecisionAccepted>(
        { method: "POST", route: "createDecision", body },
        200,
        "DecisionAccepted",
        signal,
      );
    },

    async streamEvents(sessionId, handlers, options = {}) {
      const id = checkSession(sessionId);
      const extra: Record<string, string> = { Accept: "text/event-stream" };
      if (options.lastEventId !== undefined) {
        if (!Number.isInteger(options.lastEventId) || !SEQ.test(String(options.lastEventId))) {
          throw new InputError("The event id is not valid.");
        }
        extra["Last-Event-ID"] = String(options.lastEventId);
      }
      const path = OPERATIONS.streamEvents.path.replace("{session_id}", id);
      let res: Response;
      try {
        res = await fetchFn(origin + path, {
          method: "GET",
          headers: headers(extra),
          credentials: "omit",
          redirect: "error",
          signal: options.signal,
        });
      } catch (error) {
        if (options.signal?.aborted) return;
        throw new NetworkError();
      }
      if (!res.ok) throw apiError(res.status, await readJson(res, options.signal));
      const type = res.headers.get("content-type") ?? "";
      if (!type.startsWith("text/event-stream") || res.body === null) {
        throw new ProtocolError("streamEvents");
      }
      const reader = res.body.getReader();
      const parser = new SseParser();
      try {
        for (;;) {
          let chunk: { done: boolean; value?: Uint8Array };
          try {
            chunk = await reader.read();
          } catch (error) {
            if (options.signal?.aborted) return;
            throw new NetworkError();
          }
          if (chunk.done) break;
          if (chunk.value === undefined) continue;
          for (const item of parser.push(chunk.value)) {
            if (item.kind === "frame") {
              const decoded = decodeFrame(item);
              if (decoded.kind === "event") handlers.onEvent(decoded.event);
              else handlers.onMalformed?.(decoded.reason);
            } else {
              handlers.onMalformed?.(item.kind === "oversize" ? "event too large" : "bad encoding");
            }
          }
        }
      } finally {
        parser.end();
        // Close the connection too, also when a handler threw: the server holds one stream a session.
        reader.cancel().catch(() => {});
      }
    },
  };
}
