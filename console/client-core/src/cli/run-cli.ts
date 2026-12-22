// The headless run client (step 21.20q, slice 1; ADR 0039 D2 and D3). One question goes to the local
// console server, and the answer is printed. The idea comes from the OpenCode run command; the code
// is ours. It holds no server code and no AWS or Bedrock credential. The token is read from the token
// file and is never printed. Every string from the server goes through clean().
import { parseArgs } from "node:util";
import { join } from "node:path";
import { type Api, createApi, type FetchLike, MAX_MESSAGE_BYTES } from "../api";
import { ApiError, ConfigError, InputError, NetworkError, ProtocolError } from "../errors";
import type { StreamEvent, ToolResultEvent, TurnAccepted, TurnDone, TurnFailed } from "../api-schema.gen";
import { clean } from "../sanitize";
import { readTokenFile, TokenFileError } from "../token-file";

/** The server default, the same as the terminal client and the example. Only a loopback http URL is accepted. */
export const DEFAULT_URL = "http://127.0.0.1:8765";
/** The turn limit when --timeout is not given, in seconds. */
export const DEFAULT_TIMEOUT_S = 120;
/** The longest turn limit, in seconds. */
export const MAX_TIMEOUT_S = 600;
/** The whole stream of one run may hold at most this many bytes (4 MiB). */
export const MAX_STREAM_BYTES = 4 * 1024 * 1024;
/** More malformed frames than this end the run. */
export const MAX_MALFORMED = 50;
/** A cancel request has this long to finish after a timeout. */
export const CANCEL_CAP_MS = 3000;
const SESSION_ID = /^[0-9a-f]{32}$/;
/** A lone surrogate is not text. The server refuses it too. */
const BROKEN_TEXT = /\p{Cs}/u;

export const USAGE_TEXT =
  'Usage: cerberus-run [--session <id> | --last] [--tools] [--timeout <s>] -- "<question>" (use - to read the question from stdin)';
export const NO_SERVER_TEXT = "No console server is running on this machine. Start it with: make app-investigator";
export const TOKEN_REFUSED_TEXT = "The token was refused. The server may have restarted; run again.";
export const QUESTION_TEXT = "The question is empty or too long.";
export const QUESTION_BAD_TEXT = "The question is not valid text.";
export const SESSION_TEXT = "The session id is not valid.";
export const TIMEOUT_TEXT = "The timeout is not valid. Use a whole number from 1 to 600 seconds.";
export const NO_SESSION_TEXT = "There is no stored session to continue.";
export const TURN_FAILED_TEXT = "The turn failed";
export const BAD_DATA_TEXT = "The server sent bad data.";
export const ENDED_TEXT = "The stream ended early.";
export const TOO_MUCH_TEXT = "The server sent too much data.";
export const UNEXPECTED_TEXT = "The server sent an unexpected reply.";
export const FAILED_TEXT = "The run failed.";
/** The fixed text for each refusal the server sends for a question (exit 4). */
const REFUSED = new Map<string, string>([
  ["busy", "The server refused the question: the session is busy."],
  ["bad_ref", "The server refused the question: a reference in it is not valid."],
  ["session_limit", "The server refused the question: the session limit is reached."],
  ["session_ended", "The server refused the question: the session has ended."],
  ["not_found", "The server refused the question: the session was not found."],
]);

/** Everything the run touches from outside. Tests pass fakes; the entry passes the process. */
export interface CliIo {
  env: Readonly<Record<string, string | undefined>>;
  /** The home folder. The default token file is under it. */
  home: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Read up to `max` bytes of standard input. */
  readStdin(max: number): Promise<Uint8Array>;
  exit(code: number): void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** A run that ends with a code and one fixed line (or no line). */
class Stop extends Error {
  readonly code: number;
  readonly text: string;
  constructor(code: number, text: string) {
    super(text);
    this.code = code;
    this.text = text;
  }
}

/** The events a turn needs. All other events are only counted. */
type Kept = ToolResultEvent | TurnDone | TurnFailed;

/** The state of one run. A retry after a refused token keeps the session and the turn. */
interface RunState {
  api: Api;
  baseUrl: string;
  tokenPath: string;
  overflow: { tooMuch: boolean };
  last: boolean;
  tools: boolean;
  question: string;
  sessionId?: string;
  turn?: number;
  accepted: boolean;
}

/** The plain fetch with the proxy off (the same as createApi's default). */
const baseFetch: FetchLike = (url, init) => fetch(url, { ...init, proxy: false } as RequestInit);

/**
 * Stop reading a stream after MAX_STREAM_BYTES. The stream then ends early and the run reports it.
 * Only the event stream is counted. Other replies pass through unchanged.
 */
function capStream(base: FetchLike, overflow: { tooMuch: boolean }): FetchLike {
  return async (url, init) => {
    const res = await base(url, init);
    if (!url.endsWith("/events") || res.body === null || !res.ok) return res;
    const reader = res.body.getReader();
    let total = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const result = await reader.read();
        if (result.done) {
          controller.close();
          return;
        }
        total += result.value.byteLength;
        if (total > MAX_STREAM_BYTES) {
          overflow.tooMuch = true;
          controller.close();
          reader.cancel().catch(() => {});
          return;
        }
        controller.enqueue(result.value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: res.status, headers: res.headers });
  };
}

function makeApi(baseUrl: string, token: string, overflow: { tooMuch: boolean }): Api {
  return createApi({ baseUrl, token, fetch: capStream(baseFetch, overflow) });
}

/** An environment value that is unset or empty gives the default (the same rule as the terminal client). */
function pick(value: string | undefined, fallback: string): string {
  return value !== undefined && value !== "" ? value : fallback;
}

/** Read the token file. A bad file is a usage-level error (exit 2) and names no path. */
function readTokenOrStop(path: string): string {
  try {
    return readTokenFile(path);
  } catch (error) {
    if (error instanceof TokenFileError) throw new Stop(2, error.message);
    throw error;
  }
}

function parseTimeout(value: string | undefined): number {
  if (value === undefined) return DEFAULT_TIMEOUT_S;
  const seconds = /^[0-9]{1,3}$/.test(value) ? Number(value) : 0;
  if (seconds < 1 || seconds > MAX_TIMEOUT_S) throw new Stop(2, TIMEOUT_TEXT);
  return seconds;
}

/** One question from argv, or from stdin when the question is "-". A path is never read. */
async function readQuestion(given: string, io: CliIo): Promise<string> {
  let text = given;
  if (given === "-") {
    const bytes = await io.readStdin(MAX_MESSAGE_BYTES + 1);
    if (bytes.byteLength > MAX_MESSAGE_BYTES) throw new Stop(2, QUESTION_TEXT);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Stop(2, QUESTION_BAD_TEXT);
    }
  }
  if (BROKEN_TEXT.test(text)) throw new Stop(2, QUESTION_BAD_TEXT);
  const size = new TextEncoder().encode(text).byteLength;
  if (size < 1 || size > MAX_MESSAGE_BYTES) throw new Stop(2, QUESTION_TEXT);
  return text;
}

/** Map a server refusal to an exit code. The text is fixed; any other server text is cleaned. */
function apiStop(error: ApiError): Stop {
  const refused = REFUSED.get(error.code);
  if (refused !== undefined) return new Stop(4, refused);
  const detail = clean(error.text);
  const head = `The server returned an error (${error.code})`;
  return new Stop(1, detail === "" ? `${head}.` : `${head}: ${detail}`);
}

/** Map any error of a run to its exit code and line. */
function failure(error: unknown): Stop {
  if (error instanceof Stop) return error;
  if (error instanceof ApiError) return apiStop(error);
  if (error instanceof NetworkError) return new Stop(3, NO_SERVER_TEXT);
  if (error instanceof ConfigError || error instanceof InputError) return new Stop(2, error.message);
  if (error instanceof ProtocolError) return new Stop(1, UNEXPECTED_TEXT);
  return new Stop(1, FAILED_TEXT);
}

/**
 * Send one question and wait for the turn. The stream starts first, so a fast turn cannot finish
 * before the client reads it: the events wait in `seen` until the turn number is known.
 * Returns the cleaned answer. Output of tool lines goes to stderr at once.
 */
async function askOnce(state: RunState, io: CliIo, signal: AbortSignal): Promise<string> {
  const api = state.api;
  if (state.sessionId === undefined) {
    if (state.last) {
      const { sessions } = await api.listSessions(1, signal);
      const newest = sessions[0];
      if (newest === undefined) throw new Stop(4, NO_SESSION_TEXT);
      state.sessionId = newest.session_id;
    } else {
      state.sessionId = (await api.createSession(undefined, signal)).session_id;
    }
  }
  const sessionId = state.sessionId;
  const streamCtrl = new AbortController();
  const stopStream = (): void => streamCtrl.abort();
  let wake: (() => void) | undefined;
  const notify = (): void => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const seen: Kept[] = [];
  const flags = { frames: 0, malformed: 0, badData: false };
  let ended = false;
  let streamError: unknown;
  signal.addEventListener("abort", stopStream, { once: true });
  signal.addEventListener("abort", notify, { once: true });
  try {
    // Started before createTurn: the server sends the turn events on this stream.
    const streaming = api.streamEvents(
      sessionId,
      {
        onEvent(event: StreamEvent) {
          flags.frames += 1;
          if (event.type === "tool_result" || event.type === "turn_done" || event.type === "turn_failed") {
            seen.push(event);
          }
          notify();
        },
        onMalformed() {
          flags.malformed += 1;
          if (flags.malformed > MAX_MALFORMED) {
            flags.badData = true;
            streamCtrl.abort();
          }
          notify();
        },
      },
      { signal: streamCtrl.signal },
    );
    streaming.then(
      () => {
        ended = true;
        notify();
      },
      (error: unknown) => {
        streamError = error;
        ended = true;
        notify();
      },
    );

    let accepted: TurnAccepted;
    try {
      accepted = await api.createTurn(sessionId, state.question, undefined, signal);
    } catch (error) {
      streamCtrl.abort();
      throw error;
    }
    state.accepted = true;
    state.turn = accepted.turn;

    let next = 0;
    for (;;) {
      if (signal.aborted) throw new Stop(5, "");
      while (next < seen.length) {
        const event = seen[next];
        next += 1;
        if (event.turn !== accepted.turn) continue;
        if (event.type === "tool_result") {
          if (state.tools) io.stderr(`tool ${clean(event.name)} ${event.ok ? "ok" : "failed"}\n`);
        } else if (event.type === "turn_done") {
          return clean(event.text);
        } else {
          const detail = clean(event.text);
          const head = `${TURN_FAILED_TEXT} (${clean(event.reason)}).`;
          throw new Stop(1, detail === "" ? head : `${head}\n${detail}`);
        }
      }
      if (flags.badData) throw new Stop(1, BAD_DATA_TEXT);
      if (state.overflow.tooMuch) throw new Stop(1, TOO_MUCH_TEXT);
      if (streamError !== undefined) {
        // A stream that failed after frames came in has ended early, not missed the server.
        if (streamError instanceof NetworkError && flags.frames > 0) throw new Stop(1, ENDED_TEXT);
        throw streamError;
      }
      if (ended) throw new Stop(1, ENDED_TEXT);
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    streamCtrl.abort();
    signal.removeEventListener("abort", stopStream);
    signal.removeEventListener("abort", notify);
  }
}

/** Run askOnce. A refused token is re-read once and the call is retried once (only before a turn exists). */
async function converse(state: RunState, io: CliIo, signal: AbortSignal): Promise<string> {
  let retried = false;
  for (;;) {
    try {
      return await askOnce(state, io, signal);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (state.accepted || retried) throw new Stop(3, TOKEN_REFUSED_TEXT);
      retried = true;
      let token: string;
      try {
        token = readTokenFile(state.tokenPath);
      } catch {
        throw new Stop(3, TOKEN_REFUSED_TEXT);
      }
      state.api = makeApi(state.baseUrl, token, state.overflow);
    }
  }
}

/** A turn that ran out of time: a best-effort cancel (3 s cap), then exit 5. */
async function timeoutExit(state: RunState, io: CliIo, seconds: number): Promise<number> {
  if (state.sessionId !== undefined && state.turn !== undefined) {
    const cancel = new AbortController();
    const cap = io.setTimer(() => cancel.abort(), CANCEL_CAP_MS);
    try {
      await state.api.cancelTurn(state.sessionId, state.turn, cancel.signal);
    } catch {
      // Best effort: the turn may already have ended.
    } finally {
      io.clearTimer(cap);
    }
  }
  io.stderr(`The turn did not finish within ${seconds} seconds.\n`);
  return 5;
}

/** The flags of the run. `--json` is not here yet (slice 2): it is an unknown flag until then. */
const OPTIONS = {
  session: { type: "string" },
  last: { type: "boolean" },
  tools: { type: "boolean" },
  timeout: { type: "string" },
} as const;

function parseRaw(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, strict: true, allowPositionals: true });
  } catch {
    // The parser's own text can echo what the user typed (a token, say), so it is never printed.
    throw new Stop(2, USAGE_TEXT);
  }
}

function parseArguments(argv: readonly string[]): {
  question: string;
  session?: string;
  last: boolean;
  tools: boolean;
  timeoutS: number;
} {
  const { values, positionals } = parseRaw(argv);
  if (positionals.length !== 1) throw new Stop(2, USAGE_TEXT);
  if (values.session !== undefined && values.last) throw new Stop(2, USAGE_TEXT);
  if (values.session !== undefined && !SESSION_ID.test(values.session)) throw new Stop(2, SESSION_TEXT);
  return {
    question: positionals[0],
    session: values.session,
    last: values.last ?? false,
    tools: values.tools ?? false,
    timeoutS: parseTimeout(values.timeout),
  };
}

async function execute(argv: readonly string[], io: CliIo): Promise<number> {
  const args = parseArguments(argv);
  const question = await readQuestion(args.question, io);
  const baseUrl = pick(io.env.CERBERUS_INV_URL, DEFAULT_URL);
  const tokenPath = pick(io.env.CERBERUS_INV_TOKEN_FILE, join(io.home, ".cerberus", "console.token"));
  const token = readTokenOrStop(tokenPath);
  const overflow = { tooMuch: false };
  const state: RunState = {
    api: makeApi(baseUrl, token, overflow),
    baseUrl,
    tokenPath,
    overflow,
    last: args.last,
    tools: args.tools,
    question,
    sessionId: args.session,
    accepted: false,
  };

  const controller = new AbortController();
  let timedOut = false;
  const timer = io.setTimer(() => {
    timedOut = true;
    controller.abort();
  }, args.timeoutS * 1000);
  try {
    const answer = await converse(state, io, controller.signal);
    io.stdout(`${answer}\n`);
    return 0;
  } catch (error) {
    if (timedOut) return timeoutExit(state, io, args.timeoutS);
    throw error;
  } finally {
    io.clearTimer(timer);
  }
}

/**
 * The run client. It returns the exit code and calls io.exit with it. The codes:
 * 0 ok, 1 turn failed or a bad stream, 2 usage or bad config or bad token file or a bad question,
 * 3 no server or a refused token, 4 refused by the server, 5 timeout.
 */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let code: number;
  try {
    code = await execute(argv, io);
  } catch (error) {
    const stop = failure(error);
    if (stop.text !== "") io.stderr(`${stop.text}\n`);
    code = stop.code;
  }
  io.exit(code);
  return code;
}
