// Find a running shared service (card 21.23f). The terminal client only: the web bundle has no node:fs.
// It reads the records of ~/.cerberus and asks /api/health with no token. It writes nothing, it never
// starts a service, and it never deletes a stale record.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { FetchLike } from "console-client-core";

export const UNTRUSTED_TEXT = "The shared service record was not trusted.";
/** The largest port record, disabled flag and health body that are read. */
export const MAX_PORT_BYTES = 32;
export const MAX_HEALTH_BYTES = 4096;
export const HEALTH_MS = 1000;
const ENABLED = "false\n";
const PORT_RECORD = /^([1-9][0-9]{0,4}) ([1-9][0-9]{0,9})\n$/;
const MAX_PORT = 65535;
const MAX_PID = 2147483647;

export interface Discovery {
  url?: string;
  notice?: string;
}

export interface DiscoverOptions {
  home: string;
  fetch: FetchLike;
  timeoutMs?: number;
}

/** A state file or folder that fails the type, owner or mode check. */
class Untrusted extends Error {}
/** A file that holds more than its bound. */
class Oversize extends Error {}

const owned = (info: { uid: number; mode: number }) => info.uid === process.getuid?.() && (info.mode & 0o077) === 0;

/** The bytes of a state file, or undefined when it is absent. */
function readRecord(path: string, cap: number): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Untrusted();
  }
  try {
    const info = fstatSync(fd);
    // nlink 0 is a file that a rename has just replaced: not a second link.
    if (!info.isFile() || !owned(info) || info.nlink > 1) throw new Untrusted();
    const buffer = Buffer.alloc(cap + 1);
    const count = readSync(fd, buffer, 0, buffer.length, null);
    if (count > cap) throw new Oversize();
    return buffer.toString("latin1", 0, count);
  } finally {
    closeSync(fd);
  }
}

/** Status 200, ok and investigator both true, in a small body. Anything else is false. */
async function healthy(port: number, fetchFn: FetchLike, timeoutMs: number): Promise<boolean> {
  try {
    // Bun sends even a loopback request through HTTP_PROXY. `proxy: false` stops it.
    const response = await fetchFn(`http://127.0.0.1:${port}/api/health`, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      proxy: false,
    } as RequestInit);
    if (response.status !== 200 || response.body === null) return false;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_HEALTH_BYTES) {
        await reader.cancel();
        return false;
      }
      chunks.push(value);
    }
    const answer = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return answer?.ok === true && answer?.investigator === true;
  } catch {
    return false;
  }
}

/** No port record at all: an owner who never ran the service. A link or an odd file is a record. */
function noRecord(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * The URL of a running shared service, if its records pass every check and it answers. A record that
 * fails the type, owner or mode check gives one notice. A missing or stale record gives nothing.
 */
export async function discoverService(options: DiscoverOptions): Promise<Discovery> {
  const folder = join(options.home, ".cerberus");
  let port: number;
  let pid: number;
  try {
    if (noRecord(join(folder, "service.port"))) return {};
    const info = lstatSync(folder);
    if (!info.isDirectory() || !owned(info)) throw new Untrusted();
    const flag = readRecord(join(folder, "service.disabled"), ENABLED.length);
    if (flag !== undefined && flag !== ENABLED) return {};
    const record = PORT_RECORD.exec(readRecord(join(folder, "service.port"), MAX_PORT_BYTES) ?? "");
    if (record === null) return {};
    port = Number(record[1]);
    pid = Number(record[2]);
    if (port > MAX_PORT || pid > MAX_PID) return {};
    process.kill(pid, 0); // throws when no process of this user has the id: a stale record
  } catch (error) {
    return error instanceof Untrusted ? { notice: UNTRUSTED_TEXT } : {};
  }
  const answers = await healthy(port, options.fetch, options.timeoutMs ?? HEALTH_MS);
  return answers ? { url: `http://127.0.0.1:${port}` } : {};
}
