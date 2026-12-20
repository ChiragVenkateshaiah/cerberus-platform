// The public surface of console/client-core (ADR 0040 D3). No UI code lives here.
export * from "./api-schema.gen";
export { createApi, MAX_MESSAGE_BYTES, MAX_REPLY_BYTES, MAX_SESSIONS, TOKEN_HEADER } from "./api";
export type { Api, ClientOptions, FetchLike, StreamHandlers } from "./api";
export { ApiError, ConfigError, ERROR_CODES, InputError, NetworkError, ProtocolError } from "./errors";
export type { ErrorCode } from "./errors";
export { decodeFrame, EVENT_TYPES } from "./events";
export { clean } from "./sanitize";
export { COMMAND_SPECS, commandLine, commandSpec, EXPORT_TEXT, filterCommands, isBlockedWhileRunning, isKnownCommand, MAX_COMMAND_QUERY, normaliseCommandQuery, QUIT_WEB_TEXT, slashArgument, slashName } from "./commands";
export type { CommandSpec } from "./commands";
export { filterSessions, MAX_QUERY, MAX_RESULTS, NO_MESSAGE, normaliseQuery, sessionLine, sessionTitle, TITLE_CHARS } from "./sessions";
export { MAX_BYTES, SseParser } from "./sse";
export type { SseItem } from "./sse";
export { conforms, violation } from "./validate";
export type { Node } from "./node";
export { initialState, MAX_ERRORS, MAX_TIMELINE, reduce } from "./reducer";
export type { Action, ConsoleState, ErrorEntry, Status, TimelineEntry, ToolEntry } from "./reducer";
export { createConsoleStore } from "./store";
