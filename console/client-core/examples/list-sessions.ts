// Step 21.20h (ADR 0039 D3, ADR 0041 D2): a minimal example client. It lists the stored sessions
// as text and prints one aggregate line. It uses the fake model and a local server only. It holds
// no AWS or Bedrock credential and it sends no message.
//
// Usage (in console/client-core, with the local server running on 127.0.0.1):
//   CERBERUS_INV_URL=http://127.0.0.1:8765 bun run example
// The token is read from CERBERUS_INV_TOKEN_FILE, or ~/.cerberus/console.token. It is never an
// argument, never in the URL, and never printed. The terminal client (console/tui/src/config.ts)
// has a race-free reader; this example keeps its checks short.
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Api, createApi, MAX_PAGE } from "../src/api";
import { clean } from "../src/sanitize";
import { sessionLine } from "../src/sessions";

/** The server default, the same as the terminal client. Only a loopback http URL is accepted. */
export const DEFAULT_URL = "http://127.0.0.1:8765";
/** A token is 64 hex characters. The bound stops a large file from being read. */
const MAX_TOKEN_BYTES = 256;

/** Read the token file. It must be a regular file (not a link) with no group or other bits. */
export function readTokenFile(path: string): string {
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(path);
  } catch {
    throw new Error("The token file is missing or cannot be read.");
  }
  if (!info.isFile()) throw new Error("The token file must be a regular file.");
  if ((info.mode & 0o077) !== 0) throw new Error("The token file must not be readable by group or others (use mode 0600).");
  if (info.size > MAX_TOKEN_BYTES) throw new Error("The token file is too large.");
  return readFileSync(path, "utf8").trim();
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
