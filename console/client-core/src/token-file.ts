// The one token-file reader of client-core (ADR 0039 D3). Every client that reads the token uses this
// function. It opens the file without following a link, then checks the open descriptor, then reads
// from that descriptor only. A refusal names no path and no token.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

/** A token is 64 hex characters. The bound stops a large file from being read. */
export const MAX_TOKEN_BYTES = 256;

/** A token file refusal. The message is fixed text: it names no path and no token. */
export class TokenFileError extends Error {}

/** The token file does not exist (no server has written it yet). The message still names no path. */
export class TokenFileMissingError extends TokenFileError {}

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
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new TokenFileError("The token file must be a regular file and not a link.");
    }
    if (code === "ENOENT") throw new TokenFileMissingError("The token file is missing or cannot be read.");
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
