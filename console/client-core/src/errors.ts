// Typed errors. Messages are fixed text: they never hold a token, a header, a URL or a value
// from the server. The server's own text (ApiError.text) is data: show it as text, never as markup.

/** The error codes the server sends (cerberus_investigator/app.py and the Guard in cerberus_app/server.py). Any other code is "unknown". */
export const ERROR_CODES = [
  "refused",
  "unauthorized",
  "forbidden",
  "not_found",
  "method_not_allowed",
  "busy",
  "bad_ref",
  "not_running",
  "session_ended",
  "session_limit",
  "too_large",
  "media_type",
  "unavailable",
  "item_unknown",
  "item_changed",
  "note_refused",
  "marks_busy",
  "log_unusable",
  "log_full",
  "rate_limited",
  "unexpected",
  "unknown",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly text: string;
  constructor(status: number, code: ErrorCode, text: string) {
    super(`The server refused the request (${status} ${code}).`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.text = text;
  }
}

/** The server replied, but not with the shape the OpenAPI file names. */
export class ProtocolError extends Error {
  constructor(route: string) {
    super(`The server sent an unexpected reply to ${route}.`);
    this.name = "ProtocolError";
  }
}

/** The request did not reach the server or the reply did not arrive. */
export class NetworkError extends Error {
  constructor() {
    super("The request did not complete.");
    this.name = "NetworkError";
  }
}

/** A value the client refuses to send (checked before the request leaves). */
export class InputError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "InputError";
  }
}

/** A base URL or a token that is not allowed. The token is never named in the message. */
export class ConfigError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ConfigError";
  }
}
