// The draft read of the terminal client (ADR 0047 D3). It reads one `<name>.txt` file from ~/.cerberus/drafts, a folder
// that the owner makes with `mkdir -m 700`. The console never makes, lists, writes, renames or deletes anything there.
// The rules are the import reader's (import-file.ts): a real folder (no link), owned by this user, with no group or
// other write bit; the file opens with O_NOFOLLOW and O_NONBLOCK and is checked with fstat (a regular file with one
// link, owned by this user, with no group or other write bit). The text is read up to DRAFT_MAX_BYTES: a file over that is refused,
// never cut. The bytes must be strict UTF-8, and then the text is cleaned as a paste is (line breaks kept).
import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DRAFT_EXTENSION, DRAFT_MAX_BYTES, parseDraftName, pasteText } from "console-client-core";

/** The notice of a name that is not a draft name. The name is not shown. */
export const DRAFT_NAME_TEXT = "That is not a draft name. Use a to z, 0 to 9 and dashes, up to 40 characters. Nothing was read.";
/** The notice of a name with no file in the draft folder, or no draft folder. */
export const DRAFT_MISSING_TEXT = "No draft file has that name. Nothing was read.";
/** The notice of a folder that is not a private folder of this user (a link, a file, another owner, or a write bit). */
export const DRAFT_FOLDER_TEXT = "The draft folder is not a private folder of this user. Nothing was read.";
/** The notice of a file that is not a private regular file of this user (a link, a folder, a pipe, a hard link, another owner, or a write bit). */
export const DRAFT_FILE_TEXT = "The draft file is not a private file of this user. Nothing was read.";
/** The notice of a file over the limit. It is refused, not cut. */
export const DRAFT_LARGE_TEXT = `The draft file is over ${DRAFT_MAX_BYTES} bytes. Nothing was read.`;
/** The notice of a file that changed while it was read: it grew after its size was checked. */
export const DRAFT_CHANGED_TEXT = "The draft file changed while it was read. Nothing was read.";
/** The notice of bytes that are not UTF-8. */
export const DRAFT_NOT_UTF8_TEXT = "The draft file is not UTF-8 text. Nothing was read.";
/** The notice of a file with no text, or only spaces and line breaks. */
export const DRAFT_EMPTY_TEXT = "The draft file is empty.";
/** The notice of a file that cannot be read for another reason. No system text is shown. */
export const DRAFT_UNREADABLE_TEXT = "The draft file could not be read. Nothing was read.";

/** The result of a draft read. The text is cleaned and ready for the draft; the notice is fixed text. */
export type DraftFileRead = { ok: true; text: string } | { ok: false; notice: string };

/** One read at a position. The default is FileHandle.read; a test may pass its own to simulate a file that grew. */
export type ReadAt = (
  handle: FileHandle,
  buffer: Uint8Array,
  offset: number,
  length: number,
  position: number,
) => Promise<{ bytesRead: number }>;

const readFromHandle: ReadAt = (handle, buffer, offset, length, position) => handle.read(buffer, offset, length, position);

/** The close of the file handle. The default is FileHandle.close; a test may pass one that fails. */
export type CloseFile = (handle: FileHandle) => Promise<void>;

const closeHandle: CloseFile = (handle) => handle.close();

/** The draft folder: ~/.cerberus/drafts, from the home folder as export-file.ts and import-file.ts resolve it. */
export function defaultDraftDir(): string {
  return join(homedir(), ".cerberus", "drafts");
}

/**
 * Read one draft by its name (without the extension) from the draft folder. A test passes its own folder, its own
 * read and its own owner id. A missing file or folder gives DRAFT_MISSING_TEXT; every refusal gives its fixed notice,
 * so no path, file text or system text is shown. Nothing is made, changed, listed or removed.
 * The folder is checked against `uid` and the file against `fileUid`: a test passes the two apart.
 */
export async function readDraftFile(
  name: string,
  dir: string = defaultDraftDir(),
  readAt: ReadAt = readFromHandle,
  uid: number | undefined = process.getuid?.(),
  fileUid: number | undefined = uid,
  closeFile: CloseFile = closeHandle,
): Promise<DraftFileRead> {
  const bare = parseDraftName(name);
  if (bare === null) return { ok: false, notice: DRAFT_NAME_TEXT };
  try {
    const folder = await lstat(dir);
    if (!folder.isDirectory() || (uid !== undefined && folder.uid !== uid)) return { ok: false, notice: DRAFT_FOLDER_TEXT };
    if ((folder.mode & 0o022) !== 0) return { ok: false, notice: DRAFT_FOLDER_TEXT };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: false, notice: DRAFT_MISSING_TEXT };
    return { ok: false, notice: DRAFT_FOLDER_TEXT };
  }
  let handle: FileHandle;
  try {
    handle = await open(join(dir, bare + DRAFT_EXTENSION), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { ok: false, notice: DRAFT_MISSING_TEXT };
    if (code === "EACCES" || code === "EPERM") return { ok: false, notice: DRAFT_UNREADABLE_TEXT };
    // A link is refused by O_NOFOLLOW (ELOOP on Linux), and any other open failure is refused the same way.
    return { ok: false, notice: DRAFT_FILE_TEXT };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { ok: false, notice: DRAFT_FILE_TEXT };
    if (info.nlink !== 1) return { ok: false, notice: DRAFT_FILE_TEXT };
    if (fileUid !== undefined && info.uid !== fileUid) return { ok: false, notice: DRAFT_FILE_TEXT };
    if ((info.mode & 0o022) !== 0) return { ok: false, notice: DRAFT_FILE_TEXT };
    if (info.size > DRAFT_MAX_BYTES) return { ok: false, notice: DRAFT_LARGE_TEXT };
    // One byte past the size is read. A file that grew since the check gives more bytes than its size, and is refused.
    const limit = info.size + 1;
    const buffer = new Uint8Array(limit);
    let filled = 0;
    while (filled < limit) {
      const { bytesRead } = await readAt(handle, buffer, filled, limit - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > info.size) return { ok: false, notice: DRAFT_CHANGED_TEXT };
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, filled));
    } catch {
      return { ok: false, notice: DRAFT_NOT_UTF8_TEXT };
    }
    const cleaned = pasteText(text);
    if (cleaned.trim() === "") return { ok: false, notice: DRAFT_EMPTY_TEXT };
    return { ok: true, text: cleaned };
  } catch {
    return { ok: false, notice: DRAFT_UNREADABLE_TEXT };
  } finally {
    // A failed close changes nothing that was read, so it is ignored and the read keeps its result.
    try {
      await closeFile(handle);
    } catch {
      // Ignored: see above.
    }
  }
}
