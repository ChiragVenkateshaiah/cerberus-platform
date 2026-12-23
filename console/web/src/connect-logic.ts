// The logic of the Connect view (ADR 0039 D3, ADR 0040 D6). It has no DOM code, so bun test runs it.
// The token goes into createApi and nowhere else. This file keeps no token, no store and no storage.
import {
  ApiError,
  ConfigError,
  InputError,
  NetworkError,
  ProtocolError,
  createApi,
  type Api,
  type ErrorCode,
  type FetchLike,
  type ModelList,
} from "console-client-core";

export const TOKEN_REFUSED = "Token refused. Another server may have replaced it. Restart one server.";
export const ORIGIN_REFUSED = "Open the console at http://127.0.0.1 with its port, not localhost. Another address is refused.";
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

/** The browser fetch. createApi's default fetch uses a Bun-only option, so the web passes this one. */
export const browserFetch: FetchLike = (input, init) => fetch(input, init);

/**
 * The API base URL for a page origin: only http://127.0.0.1:PORT. "localhost" is refused, because
 * createApi sends it to 127.0.0.1, a different origin from the page, and the CSP blocks that fetch.
 * Any other origin gives null, and the view shows ORIGIN_REFUSED. createApi checks the URL again.
 */
export function originOf(pageOrigin: string): string | null {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(pageOrigin)) return null;
  let url: URL;
  try {
    url = new URL(pageOrigin);
  } catch {
    return null;
  }
  // The origin must come back unchanged, so a port the URL rewrites is refused too.
  return url.origin === pageOrigin ? pageOrigin : null;
}

/** The code and the fixed text to show for an error. Same rules as the terminal client. */
export function failureOf(error: unknown): { code: string; text: string } {
  if (error instanceof ApiError) {
    if (error.status === 401) return { code: "unauthorized", text: TOKEN_REFUSED };
    return { code: error.code, text: CODE_TEXT[error.code] };
  }
  // The messages of these classes are fixed text in client-core (errors.ts).
  if (error instanceof NetworkError || error instanceof ProtocolError) return { code: "network", text: error.message };
  if (error instanceof InputError || error instanceof ConfigError) return { code: "config", text: error.message };
  return { code: "unknown", text: REQUEST_FAILED };
}

export type ConnectOutcome =
  | { ok: true; api: Api; count: number; models: ModelList["models"] }
  | { ok: false; code: string; text: string };

/**
 * Connect with one token and ask for the models. `takeToken` returns the token once, and the caller
 * clears its input. The token is passed to createApi and to no other value that this file returns.
 */
export async function connectWith(
  baseUrl: string,
  takeToken: () => string,
  fetchFn: FetchLike = browserFetch,
): Promise<ConnectOutcome> {
  let api: Api;
  try {
    api = createApi({ baseUrl, token: takeToken(), fetch: fetchFn });
  } catch (error) {
    return { ok: false, ...failureOf(error) };
  }
  try {
    const list = await api.listModels();
    return { ok: true, api, count: list.models.length, models: list.models };
  } catch (error) {
    return { ok: false, ...failureOf(error) };
  }
}
