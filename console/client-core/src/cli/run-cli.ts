// The headless run client (step 21.20q; ADR 0039 D2 and D3). One question goes to the local
// console server, and the answer is printed, or one JSON line with --json. The idea comes from the
// OpenCode run command; the code is ours. It holds no server code and no AWS or Bedrock credential.
// The token is read from the token file and is never printed. Every string from the server goes
// through clean().
import { parseArgs } from "node:util";
import { join } from "node:path";
import { type Api, checkBaseUrl, createApi, type FetchLike, MAX_MESSAGE_BYTES } from "../api";
import { ApiError, ConfigError, InputError, NetworkError, ProtocolError } from "../errors";
import type { StreamEvent, ToolResultEvent, TurnAccepted, TurnDone, TurnFailed } from "../api-schema.gen";
import { clean } from "../sanitize";
import { readTokenFile, TokenFileError, TokenFileMissingError } from "../token-file";
import { VERSION_LINE } from "../version-line";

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
/** A cancel request has this long to finish (after a timeout or an interrupt). */
export const CANCEL_CAP_MS = 3000;
/** The longest answer that --json prints, in bytes. Cleaned text is ASCII, so a character is a byte. */
export const ANSWER_CAP_BYTES = 64 * 1024;
/**
 * Stdin is read up to the question limit, plus 3 bytes: one LF, or one CRLF, and one byte more, so
 * an overflow is seen even when the input is cut at this length.
 */
const STDIN_READ_BYTES = MAX_MESSAGE_BYTES + 3;
const SESSION_ID = /^[0-9a-f]{32}$/;
/** A lone surrogate is not text. The server refuses it too. */
const BROKEN_TEXT = /\p{Cs}/u;
/** The default error code of each exit code, when a stop does not name its own. */
const DEFAULT_CODES: Record<number, string> = { 1: "failed", 2: "usage", 3: "no_server", 4: "refused", 5: "timeout" };

export const USAGE_TEXT =
  'Usage: cerberus-run [--session <id> | --last] [--tools] [--json] [--timeout <s>] -- "<question>" (use - to read the question from stdin)';
export const NO_SERVER_TEXT = "No console server is running on this machine. Start it with: make serve";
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
export const CANCELLED_TEXT = "Cancelled.";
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

/**
 * The interrupt state of one run. The entry calls press() from its SIGINT and SIGTERM handlers.
 * The first press aborts the run; the run then cancels its turn once and exits 1. A later press
 * returns "again", and the entry exits at once.
 */
export class RunControl {
  /** The run's abort controller. The turn timer aborts it too. */
  readonly controller = new AbortController();
  private presses = 0;

  /** True once a press has come in. */
  get interrupted(): boolean {
    return this.presses > 0;
  }

  press(): "first" | "again" {
    this.presses += 1;
    if (this.presses > 1) return "again";
    this.controller.abort();
    return "first";
  }
}

/** A run that ends with a code and one fixed line (or no line). The error code and reason feed --json. */
class Stop extends Error {
  readonly code: number;
  readonly text: string;
  readonly errorCode: string;
  readonly stopReason: string | undefined;
  constructor(code: number, text: string, errorCode: string = DEFAULT_CODES[code] ?? "failed", stopReason?: string) {
    super(text);
    this.code = code;
    this.text = text;
    this.errorCode = errorCode;
    this.stopReason = stopReason;
  }
}

/** The result of one run, as --json prints it. Every field is always present; null when unknown. */
export interface Report {
  session: string | null;
  turn: number | null;
  status: "ok" | "failed" | "refused" | "timeout";
  stop_reason: string | null;
  answer: string;
  tool_calls: { name: string; ok: boolean }[];
  model_calls: number | null;
  cost: string | null;
  error_code: string | null;
  truncated: boolean;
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
  report: Report;
}

/** What runCli keeps about one run: the report, the answer, and the state once it exists. */
interface RunRecord {
  report: Report;
  answer: string;
  state?: RunState;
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

/** Read the token file. A missing file is exit 3 (no server); any other bad file is exit 2 and names no path. */
function readTokenOrStop(path: string): string {
  try {
    return readTokenFile(path);
  } catch (error) {
    if (error instanceof TokenFileMissingError) throw new Stop(3, NO_SERVER_TEXT);
    if (error instanceof TokenFileError) throw new Stop(2, error.message, "token_file");
    throw error;
  }
}

function parseTimeout(value: string | undefined): number {
  if (value === undefined) return DEFAULT_TIMEOUT_S;
  const seconds = /^[0-9]{1,3}$/.test(value) ? Number(value) : 0;
  if (seconds < 1 || seconds > MAX_TIMEOUT_S) throw new Stop(2, TIMEOUT_TEXT);
  return seconds;
}

/**
 * Strip one trailing newline from stdin bytes: a CRLF as a unit, else one LF. Inner newlines stay.
 * The limit is checked after this strip, so the newline never counts toward the 4096 bytes.
 */
function stripOneNewline(bytes: Uint8Array): Uint8Array {
  const n = bytes.byteLength;
  if (n >= 2 && bytes[n - 2] === 0x0d && bytes[n - 1] === 0x0a) return bytes.subarray(0, n - 2);
  if (n >= 1 && bytes[n - 1] === 0x0a) return bytes.subarray(0, n - 1);
  return bytes;
}

/**
 * Wait for the work, or stop waiting when the signal aborts. A stdin read that never ends is left
 * behind this way; the run ends by the timer or by a press, and the process exits after that.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new Error("the run was stopped"));
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

/** One question from argv, or from stdin when the question is "-". A path is never read. */
async function readQuestion(given: string, io: CliIo, signal: AbortSignal): Promise<string> {
  let text = given;
  if (given === "-") {
    const bytes = stripOneNewline(await untilAborted(io.readStdin(STDIN_READ_BYTES), signal));
    if (bytes.byteLength > MAX_MESSAGE_BYTES) throw new Stop(2, QUESTION_TEXT, "question");
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Stop(2, QUESTION_BAD_TEXT, "question");
    }
  }
  if (BROKEN_TEXT.test(text)) throw new Stop(2, QUESTION_BAD_TEXT, "question");
  const size = new TextEncoder().encode(text).byteLength;
  if (size < 1 || size > MAX_MESSAGE_BYTES) throw new Stop(2, QUESTION_TEXT, "question");
  return text;
}

/** Map a server refusal to an exit code. The text is fixed; any other server text is cleaned. */
function apiStop(error: ApiError): Stop {
  const refused = REFUSED.get(error.code);
  if (refused !== undefined) return new Stop(4, refused, error.code);
  const detail = clean(error.text);
  const head = `The server returned an error (${error.code})`;
  return new Stop(1, detail === "" ? `${head}.` : `${head}: ${detail}`, "server_error");
}

/** Map any error of a run to its exit code and line. */
function failure(error: unknown): Stop {
  if (error instanceof Stop) return error;
  if (error instanceof ApiError) return apiStop(error);
  if (error instanceof NetworkError) return new Stop(3, NO_SERVER_TEXT);
  if (error instanceof ConfigError || error instanceof InputError) return new Stop(2, error.message);
  if (error instanceof ProtocolError) return new Stop(1, UNEXPECTED_TEXT, "unexpected");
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
      if (newest === undefined) throw new Stop(4, NO_SESSION_TEXT, "no_session");
      state.sessionId = newest.session_id;
    } else {
      state.sessionId = (await api.createSession(undefined, signal)).session_id;
    }
    state.report.session = state.sessionId;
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
    const accepted: TurnAccepted = await api.createTurn(sessionId, state.question, undefined, signal);
    state.accepted = true;
    state.turn = accepted.turn;
    state.report.turn = accepted.turn;

    // Opened after the turn is accepted. The server keeps the events of the current turn, and a new
    // stream replays them from the start. A stream opened before the POST would replay the end of
    // the previous turn in the same session and close early. A fast turn is not lost: its events replay.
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

    let next = 0;
    for (;;) {
      if (signal.aborted) throw new Stop(5, "");
      while (next < seen.length) {
        const event = seen[next];
        next += 1;
        if (event.turn !== accepted.turn) continue;
        if (event.type === "tool_result") {
          state.report.tool_calls.push({ name: event.name, ok: event.ok });
          if (state.tools) io.stderr(`tool ${clean(event.name)} ${event.ok ? "ok" : "failed"}\n`);
        } else if (event.type === "turn_done") {
          state.report.model_calls = event.model_calls;
          return clean(event.text);
        } else {
          const detail = clean(event.text);
          const head = `${TURN_FAILED_TEXT} (${clean(event.reason)}).`;
          throw new Stop(1, detail === "" ? head : `${head}\n${detail}`, "turn_failed", event.reason);
        }
      }
      if (flags.badData) throw new Stop(1, BAD_DATA_TEXT, "bad_data");
      if (state.overflow.tooMuch) throw new Stop(1, TOO_MUCH_TEXT, "too_much");
      if (streamError !== undefined) {
        // A stream that failed after frames came in has ended early, not missed the server.
        if (streamError instanceof NetworkError && flags.frames > 0) throw new Stop(1, ENDED_TEXT, "stream_ended");
        throw streamError;
      }
      if (ended) throw new Stop(1, ENDED_TEXT, "stream_ended");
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
      if (state.accepted || retried) throw new Stop(3, TOKEN_REFUSED_TEXT, "token_refused");
      retried = true;
      let token: string;
      try {
        token = readTokenFile(state.tokenPath);
      } catch {
        throw new Stop(3, TOKEN_REFUSED_TEXT, "token_refused");
      }
      state.api = makeApi(state.baseUrl, token, state.overflow);
    }
  }
}

/** A best-effort cancel of the turn, if one exists (3 s cap). It never throws. */
async function cancelTurn(state: RunState | undefined, io: CliIo): Promise<void> {
  if (state === undefined || state.sessionId === undefined || state.turn === undefined) return;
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

/** The flags of the run. */
const OPTIONS = {
  session: { type: "string" },
  last: { type: "boolean" },
  tools: { type: "boolean" },
  json: { type: "boolean" },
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

/** --version is read before anything else (21.21 S2). Only the flags before "--" count. */
function wantsVersion(argv: readonly string[]): boolean {
  const end = argv.indexOf("--");
  const flags = end === -1 ? argv : argv.slice(0, end);
  // A --version before "--" wins even as another flag's value or with extra arguments (cli-version.test.ts).
  return flags.includes("--version");
}

/** --json is read before the parse, so a usage error still prints the JSON line. Only the flags before "--" count. */
function wantsJson(argv: readonly string[]): boolean {
  const end = argv.indexOf("--");
  const flags = end === -1 ? argv : argv.slice(0, end);
  return flags.includes("--json");
}

function emptyReport(): Report {
  return {
    session: null,
    turn: null,
    status: "failed",
    stop_reason: null,
    answer: "",
    tool_calls: [],
    model_calls: null,
    cost: null,
    error_code: null,
    truncated: false,
  };
}

/** The status word of an exit code. */
function statusOf(code: number): Report["status"] {
  if (code === 0) return "ok";
  if (code === 4) return "refused";
  if (code === 5) return "timeout";
  return "failed";
}

async function execute(argv: readonly string[], io: CliIo, run: RunRecord, control: RunControl): Promise<void> {
  const args = parseArguments(argv);
  // The timer starts before the question is read, so a stdin read that never ends is also cut.
  const controller = control.controller;
  let timedOut = false;
  const timer = io.setTimer(() => {
    timedOut = true;
    controller.abort();
  }, args.timeoutS * 1000);
  try {
    const question = await readQuestion(args.question, io, controller.signal);
    const baseUrl = pick(io.env.CERBERUS_INV_URL, DEFAULT_URL);
    // The URL is checked before the token file is read (ADR 0050 Amendment 2 D13 e). A bad URL exits 2.
    checkBaseUrl(baseUrl);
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
      report: run.report,
    };
    run.state = state;
    if (args.session !== undefined) run.report.session = args.session;
    run.answer = await converse(state, io, controller.signal);
    run.report.answer = run.answer;
  } catch (error) {
    if (control.interrupted) {
      await cancelTurn(run.state, io);
      throw new Stop(1, CANCELLED_TEXT, "cancelled");
    }
    if (timedOut) {
      await cancelTurn(run.state, io);
      throw new Stop(5, timeoutText(args.timeoutS), "timeout");
    }
    throw error;
  } finally {
    io.clearTimer(timer);
  }
}

/** The cleaned answer, cut at ANSWER_CAP_BYTES. Cleaned text is ASCII, so a character is a byte. */
function capAnswer(text: string): { text: string; truncated: boolean } {
  return text.length > ANSWER_CAP_BYTES
    ? { text: text.slice(0, ANSWER_CAP_BYTES), truncated: true }
    : { text, truncated: false };
}

/** The timeout message. The unit is singular only for exactly 1 second. */
export function timeoutText(seconds: number): string {
  return `The turn did not finish within ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}

/** One JSON object, one line. Every string goes through clean(). The key order is the contract. */
export function jsonLine(report: Report): string {
  const answer = capAnswer(clean(report.answer));
  const object = {
    // A session id is read back by --session, so a valid id is printed as it is. Only other text is cleaned.
    session: report.session === null ? null : SESSION_ID.test(report.session) ? report.session : clean(report.session),
    turn: report.turn,
    status: report.status,
    stop_reason: report.stop_reason === null ? null : clean(report.stop_reason),
    answer: answer.text,
    tool_calls: report.tool_calls.map((call) => ({ name: clean(call.name), ok: call.ok })),
    model_calls: report.model_calls,
    cost: report.cost === null ? null : clean(report.cost),
    error_code: report.error_code === null ? null : clean(report.error_code),
    truncated: answer.truncated,
  };
  return JSON.stringify(object);
}

/** The cost of the session, read from the run view. It is "none" for this build; null when the read fails. */
async function readCost(run: RunRecord, io: CliIo): Promise<string | null> {
  const session = run.report.session;
  if (session === null || run.state === undefined) return null;
  const cap = new AbortController();
  const handle = io.setTimer(() => cap.abort(), CANCEL_CAP_MS);
  try {
    const view = await run.state.api.getRun(session, cap.signal);
    return view.cost;
  } catch {
    return null;
  } finally {
    io.clearTimer(handle);
  }
}

/**
 * The run client. It returns the exit code and calls io.exit with it. The codes:
 * 0 ok, 1 turn failed, a bad stream, or a cancel, 2 usage or bad config or bad token file or a bad question,
 * 3 no server or a refused token, 4 refused by the server, 5 timeout.
 * With --json, one JSON line goes to stdout for every exit code, the errors included.
 */
export async function runCli(argv: readonly string[], io: CliIo, control: RunControl = new RunControl()): Promise<number> {
  // --version prints the one line and exits 0 before any argument, token, network or stdin read.
  if (wantsVersion(argv)) {
    io.stdout(`${VERSION_LINE}\n`);
    io.exit(0);
    return 0;
  }
  const json = wantsJson(argv);
  const run: RunRecord = { report: emptyReport(), answer: "" };
  let code: number;
  try {
    await execute(argv, io, run, control);
    code = 0;
    if (!json) io.stdout(`${run.answer}\n`);
  } catch (error) {
    const stop = failure(error);
    if (stop.text !== "") io.stderr(`${stop.text}\n`);
    code = stop.code;
    run.report.error_code = stop.errorCode;
    run.report.stop_reason = stop.stopReason ?? null;
  }
  run.report.status = statusOf(code);
  if (json) {
    run.report.cost = await readCost(run, io);
    io.stdout(`${jsonLine(run.report)}\n`);
  }
  io.exit(code);
  return code;
}
