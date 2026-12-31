// The public surface of console/client-core (ADR 0040 D3). No UI code lives here.
export * from "./api-schema.gen";
export { BASE_URL_TEXT, checkBaseUrl, createApi, MAX_MESSAGE_BYTES, MAX_REPLY_BYTES, MAX_RULES_TEXT_BYTES, MAX_SESSIONS, TOKEN_HEADER } from "./api";
export type { Api, ClientOptions, FetchLike, StreamHandlers } from "./api";
export { ApiError, ConfigError, ERROR_CODES, InputError, NetworkError, ProtocolError } from "./errors";
export type { ErrorCode } from "./errors";
export { decodeFrame, EVENT_TYPES } from "./events";
export { clean, pasteText } from "./sanitize";
export { MAX_TOKEN_BYTES, readTokenFile, TokenFileError } from "./token-file";
export { COMMAND_SPECS, commandLine, commandSpec, filterCommands, isBlockedWhileRunning, isKnownCommand, MAX_COMMAND_QUERY, normaliseCommandQuery, QUIT_WEB_TEXT, rawSlashArgument, slashArgument, slashName } from "./commands";
export type { CommandSpec } from "./commands";
export { DEFAULT_THEME, defaultConfig, isThemeName, MAX_CONFIG_BYTES, parseConsoleConfig, THEMES } from "./console-config";
export type { ConsoleConfig, ThemeName } from "./console-config";
export { configFromRecord } from "./console-config";
export { DEFAULT_SIDEBAR, DEFAULT_TOOL_BLOCKS, SETTINGS_CATALOGUE, SIDEBAR_VALUES, TOOL_BLOCK_VALUES } from "./settings-catalogue";
export type { SettingRow, SettingSection, SidebarValue, ToolBlocksStart } from "./settings-catalogue";
export { BOTH_TEXT, configDir, FAILED_TEXT, FALLBACK_TEXT, loadCliConfig, readSettingsFile, secretName } from "./cli-config";
export type { CliConfigLoad, FileRead, ReadFile } from "./cli-config";
export { EDIT_REFUSED_TEXT, editSettings } from "./settings-edit";
export type { EditRefusal, EditResult, SettingChange, TextEdit } from "./settings-edit";
export { JsoncError, MAX_DEPTH, parseJsonc } from "./jsonc";
export { AA_LARGE, AA_NORMAL, contrastRatio, GLYPHS, luminance, meetsAA, PADDING_STEPS_PX, ROLES, ROW_PX, TOKENS, TYPE_SCALE_PX } from "./design-tokens";
export type { ColourRole, Palette } from "./design-tokens";
export { chordId, chordText, DEFAULT_KEYMAP, DEFAULT_LEADER, KEY_ACTION_TEXT, KEY_ACTIONS, keymapLines, keymapSummary, LEADER_DIGIT_ACTION, LEADER_DIGIT_KEYS, LEADER_DIGIT_TEXT, LEADER_IDLE, LEADER_KEYS, LEADER_ONLY_ACTIONS, LEADER_ONLY_TEXT, LEADER_TIMEOUT_MS, leaderLines, leaderStep, MAX_CHORD_CHARS, matchAction, isReservedChord, parseChord, parseKeymap, parseLeader } from "./keymap";
export type { Chord, ChordAction, KeyAction, KeyInput, Keymap, LeaderOnlyAction, LeaderState, LeaderStep } from "./keymap";
export { DRAFT_EXTENSION, DRAFT_MAX_BYTES, DRAFT_NAME, parseDraftName } from "./draft";
export { EXPORT_CUT_PREFIX, EXPORT_END, EXPORT_MAX_BYTES, EXPORT_MAX_PAGES, EXPORT_PAGE, EXPORT_TITLE, exportLines, exportName, exportText, fetchAllHistory, lastUserFromHistory, maskExport, NO_SESSION_EXPORT_TEXT } from "./export";
export type { ExportMeta, HistoryItem, HistoryRead, SessionExport } from "./export";
export { isServerCut, lastUserText, NO_RETRY_TEXT, SENT_STORED_TEXT, TOO_LONG_TO_RETRY } from "./retry";
export { filterSessions, MAX_QUERY, MAX_RESULTS, NO_MESSAGE, normaliseQuery, sessionLine, sessionTitle, TITLE_CHARS, turnsText } from "./sessions";
export {
  MAX_RUN_STEPS,
  NO_TIMING_TEXT,
  nextFilterValue,
  RUN_ANY_TEXT,
  RUN_EMPTY_TEXT,
  RUN_NAME_CHARS,
  RUN_NO_MATCH_TEXT,
  RUN_STATUSES,
  RUN_STOP_REASONS,
  runDuration,
  runHeader,
  runLine,
  runTimeline,
} from "./run";
export type { RunFilter, RunStatus, RunStopReason } from "./run";
export { MAX_BYTES, SseParser } from "./sse";
export { CERBERUS_CODENAME, CERBERUS_STABILITY, CERBERUS_VERSION } from "./version.gen";
export { FOOTER_VERSION, VERSION_LINE } from "./version-line";
export type { SseItem } from "./sse";
export { conforms, violation } from "./validate";
export type { Node } from "./node";
export { callMeterText, compactionText, costMeterText, countOf, METER_CELLS, tokenMeterText } from "./meters";
export { initialState, MAX_ERRORS, MAX_TIMELINE, reduce } from "./reducer";
export type { Action, ConsoleState, ErrorEntry, Status, TimelineEntry, ToolEntry } from "./reducer";
export { toolHeader, toolPairs, TOOL_NAME_CHARS } from "./tools";
export { BLOCK_MAX_LINES, BLOCK_UI_START, blockBody, blockFoldMark, blockGlyph, blockHead, blockRows, blockText, blockTime, COPY_BY_HAND_TEXT, DEFAULT_BLOCK_COLUMNS, focusedRow, focusIndex, isBlockOpen, moveFocus, NO_BLOCK_TEXT, NO_RESULT_TEXT, pruneBlockUi, startBlockUi, TABLE_CELL_CHARS, toggleAll, toggleFocused } from "./blocks";
export type { BlockLine, BlockRow, BlockStatus, BlockUi } from "./blocks";
export type { ToolHeader, ToolPairs } from "./tools";
export { createConsoleStore } from "./store";
export { createTabSet, MAX_RUNNING, MAX_TABS, NEW_TAB_TEXT, RUNNING_LIMIT_TEXT, TAB_LABEL_CHARS, TAB_LIMIT_TEXT, tabLabel, type CloseResult, type OpenSessionResult, type TabHandle, type TabParts, type TabSession, type TabSet, type TabSetOptions } from "./tabs";
export {
  BAD_ID_TEXT,
  COST_TEXT,
  NO_OPEN_SESSION_TEXT,
  NO_DIFFERENCES_TEXT,
  REPLY_MISMATCH_TEXT,
  SAME_SESSION_TEXT,
  TIMING_TEXT,
  USAGE_TEXT,
  compareRuns,
  parseCompareArgs,
  replyMismatch,
  type CompareArgs,
  type CompareResult,
} from "./compare";
export { CHIP_ID_CHARS, completeRef, LINE_CHARS, MAX_REF_ROWS, MAX_REFS, parseRefs, refAtCaret, refChipText, refRows, type CompletedRef, type ParsedRefs, type RefRow, type RefToken, type RunRef, type ShownRef } from "./refs";
export { expandSpec, expandTemplate, findTemplate, menuEntries, NO_SUCH_TEMPLATE_TEXT, TEMPLATE_SPECS, templateRows, type ExpandResult, type MenuEntry, type TemplateRow, type TemplateSpec } from "./templates";
export { IMPORT_BANNER, IMPORT_MAX_BYTES, IMPORT_MAX_ITEMS, IMPORT_MAX_LINE, IMPORT_MAX_LINES, IMPORT_NOT_UTF8_TEXT, IMPORT_NO_END_TEXT, IMPORT_TERMINAL_ONLY_TEXT, IMPORT_TOO_LARGE_TEXT, IMPORT_TOO_MANY_ITEMS_TEXT, IMPORT_TOO_MANY_LINES_TEXT, IMPORT_TURNS_TEXT, parseExport, parseExportBytes } from "./import";
export type { ImportItem, ImportResult, ImportView } from "./import";
export { FINDINGS_EMPTY_TEXT, FINDINGS_FAILED_TEXT, FINDINGS_HEADER, FINDINGS_LOADING_TEXT, findingDetail, findingLine, findingText, skippedText, truncatedText } from "./findings";
export { LIVE_CONFIRM_TEXT, LIVE_NEEDS_CONFIRM_TEXT, LIVE_READ_POLICY, LIVE_TITLE, liveReadPolicy, NOT_READ_SOURCE_TEXT, shownSource, type AwsCommand, type LiveReadChoice, type LiveReadRow } from "./live-policy";
export { POLICY_FAILED_TEXT, POLICY_HEADER, POLICY_LOADING_TEXT, POLICY_TITLE, policyLimitsText, policyLine, policyRows, sizeText, toolLimitText, type PolicyRowText } from "./policy";
export { RULES_ABSENT_TEXT, RULES_FAILED_TEXT, RULES_HEADER, RULES_LOADING_TEXT, RULES_OFF_TEXT, RULES_TITLE, rulesHead, rulesLines, rulesRows, rulesSessionLabel } from "./rules-view";
export { MARK_APPROVE_LABEL, MARK_CHANGED_TEXT, MARK_DIALOG_TITLE, MARK_ERROR_TEXT, MARK_FALLBACK_TEXT, MARK_FIXED_LINE, MARK_IGNORED_TEXT, MARK_INVALID_TEXT, MARK_NO_HASH_TEXT, MARK_NO_LABEL, MARK_NOTE_LABEL, MARK_NOTE_MAX, MARK_OPEN_LABEL, MARK_REJECT_LABEL, MARK_SAVED_TEXT, MARK_WITHDRAW_LABEL, markDisplay, markScopeLabel } from "./mark-text";
export type { MarkErrorCode } from "./mark-text";
export { checkNote, markChoices, markFailureText, markLine, markRequest, markState, marksEnabled, marksIgnored } from "./marks";
export type { MarkChoice, MarkState } from "./marks";
