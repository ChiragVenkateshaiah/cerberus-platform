// The command line of the terminal client (ADR 0050 Amendment 2 D13). One fixed line for every refusal.
// No argument is ever echoed. The only I/O is the folder check, and a test can replace it.
import { realpathSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { BASE_URL_TEXT, checkBaseUrl } from "console-client-core";

/** The usage line: the refusal of a bad argument, and the output of -h (on stdout). */
export const USAGE_LINE = "Usage: cerberus-tui [directory] [--server <URL>] [--last]";
/** The refusal of a folder that is missing or is not a folder. */
export const FOLDER_TEXT = "The folder must exist.";
/** One argument holds at most this many UTF-8 bytes. */
export const MAX_ARG_BYTES = 4096;
/** The notice when a folder and --server are both given. The folder is not sent to the server. */
export const FOLDER_NOT_SENT_TEXT = "The server keeps the folder it started with. The folder argument is not sent.";

const CONTROL = /[\u0000-\u001f\u007f]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type ParsedArgs =
  | { kind: "help" }
  | { kind: "run"; directory?: string; server?: string; last: boolean }
  | { kind: "refused"; text: string };

export interface ArgsOptions {
  /** The real path of a folder, or undefined when the path is not a folder. A test can replace it. */
  resolveFolder?: (path: string) => string | undefined;
}

function resolveFolderOnDisk(path: string): string | undefined {
  try {
    const real = realpathSync(path);
    return statSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parse `[directory] [--server <URL>] [--last]`. Strict: an unknown option, a second folder, or a
 * --server without a value is refused with the usage line.
 */
export function parseTuiArgs(argv: readonly string[], options: ArgsOptions = {}): ParsedArgs {
  for (const arg of argv) {
    if (Buffer.byteLength(arg, "utf8") > MAX_ARG_BYTES || CONTROL.test(arg) || LONE_SURROGATE.test(arg)) {
      return { kind: "refused", text: USAGE_LINE };
    }
  }
  let values: { server?: string; last?: boolean; help?: boolean };
  let positionals: string[];
  let serverCount = 0;
  try {
    const parsed = parseArgs({
      args: [...argv],
      options: { server: { type: "string" }, last: { type: "boolean" }, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
      strict: true,
      tokens: true,
    });
    ({ values, positionals } = parsed);
    // Both --server and --server=URL count. parseArgs would keep the last one without a word.
    serverCount = parsed.tokens.filter((token) => token.kind === "option" && token.name === "server").length;
  } catch {
    return { kind: "refused", text: USAGE_LINE };
  }
  if (values.help === true) return { kind: "help" };
  if (serverCount > 1) return { kind: "refused", text: USAGE_LINE };
  if (positionals.length > 1) return { kind: "refused", text: USAGE_LINE };
  let server: string | undefined;
  if (values.server !== undefined) {
    try {
      checkBaseUrl(values.server);
    } catch {
      return { kind: "refused", text: BASE_URL_TEXT };
    }
    server = values.server;
  }
  let directory: string | undefined;
  if (positionals.length === 1) {
    // An empty path is refused here: realpathSync("") gives the working folder in Node.
    directory = positionals[0] === "" ? undefined : (options.resolveFolder ?? resolveFolderOnDisk)(positionals[0]);
    if (directory === undefined) return { kind: "refused", text: FOLDER_TEXT };
  }
  return { kind: "run", directory, server, last: values.last === true };
}

/** The start-screen notice for the arguments. Only a folder with --server gets one (ADR 0050 Amendment 2 D13). */
export function folderNotice(args: { directory?: string; server?: string }): string | undefined {
  return args.directory !== undefined && args.server !== undefined ? FOLDER_NOT_SENT_TEXT : undefined;
}
