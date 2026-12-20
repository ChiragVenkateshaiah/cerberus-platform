// Step 21.20h (ADR 0039 D3, ADR 0041 D2): a minimal example client. It lists the stored sessions
// as text and prints one aggregate line. It uses the fake model and a local server only. It holds
// no AWS or Bedrock credential and it sends no message.
//
// Usage (in console/client-core, with the local server running on 127.0.0.1):
//   CERBERUS_INV_URL=http://127.0.0.1:8765 bun run example
// The token is read from CERBERUS_INV_TOKEN_FILE, or ~/.cerberus/console.token. It is never an
// argument, never in the URL, and never printed. The reader opens the file without following a link
// and checks the open descriptor, the same as the terminal client (console/tui/src/config.ts).
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Api, createApi, MAX_PAGE } from "../src/api";
import { clean } from "../src/sanitize";
import { sessionLine } from "../src/sessions";

/** The server default, the same as the terminal client. Only a loopback http URL is accepted. */
export const DEFAULT_URL = "http://127.0.0.1:8765";
/** A token is 64 hex characters. The bound stops a large file from being read. */
const MAX_TOKEN_BYTES = 256;

/** A token file refusal. The message names no path and no token. */
class TokenFileError extends Error {}

/**
 * Read the token file without a check-then-read race: open without following a link, check the
 * open descriptor, then read from that descriptor only. It must be a regular file, owned by the
 * current user, with no group or other bits.
 */
export function readTokenFile(path: string): string {
  let fd: number;
  try {
    // O_NONBLOCK: a FIFO at this path is refused at the fstat check, not waited on.
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") {
      throw new TokenFileError("The token file must be a regular file and not a link.");
    }
    throw new TokenFileError("The token file is missing or cannot be read.");
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new TokenFileError("The token file must be a regular file.");
    const uid = process.getuid?.();
    if (uid === undefined || info.uid !== uid) {
      throw new TokenFileError("The token file must belong to the current user.");
    }
    if ((info.mode & 0o077) !== 0) {
      throw new TokenFileError("The token file must not be readable by group or others (use mode 0600).");
    }
    if (info.size > MAX_TOKEN_BYTES) throw new TokenFileError("The token file is too large.");
    const buffer = Buffer.alloc(MAX_TOKEN_BYTES + 1);
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_TOKEN_BYTES) throw new TokenFileError("The token file is too large.");
    }
    return buffer.subarray(0, total).toString("utf8").trim();
  } catch (error) {
    if (error instanceof TokenFileError) throw error;
    throw new TokenFileError("The token file could not be read.");
  } finally {
    closeSync(fd);
  }
}

/** One line per session (cleaned to printable text), then one aggregate line. */
export async function summarise(api: Api, limit = MAX_PAGE): Promise<string[]> {
  const { sessions } = await api.listSessions(limit);
  const lines = sessions.map((s) => clean(sessionLine(s)));
  const busy = sessions.filter((s) => s.busy).length;
  const turns = sessions.reduce((sum, s) => sum + s.turns, 0);
  lines.push(`sessions ${sessions.length}, busy ${busy}, turns ${turns}`);
  return lines;
}

async function main(): Promise<void> {
  const baseUrl = process.env.CERBERUS_INV_URL ?? DEFAULT_URL;
  const tokenPath = process.env.CERBERUS_INV_TOKEN_FILE ?? join(homedir(), ".cerberus", "console.token");
  const api = createApi({ baseUrl, token: readTokenFile(tokenPath) });
  console.log((await summarise(api)).join("\n"));
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    // The messages are fixed text (ConfigError, ApiError, the token checks above). No token or path is printed.
    console.error(error instanceof Error ? error.message : "The example failed.");
    process.exit(1);
  });
}
