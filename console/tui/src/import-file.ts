// The import read of the terminal client (card 21.20r, slice B). It reads one export file that export-file.ts
// wrote, from the same folder. The name must be a bare export file name. The folder must be a real folder (no link),
// owned by this user, with no group or other write bit. The open does not follow a link and does not wait on a pipe.
// Only a regular file that this user owns, with no group or other write bit, is read.
// The read is a read: this file adds no write, no folder change and no removal. The bytes go to the parser.
import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { IMPORT_MAX_BYTES } from "console-client-core";
import { defaultExportDir } from "./export-file";

/** The name of an export file as export-file.ts writes it: the id, the UTC stamp, and a collision suffix -2 to -9. */
const IMPORT_NAME = /^cerberus-export-[0-9a-f]{8}-\d{8}T\d{6}Z(?:-[2-9])?\.txt$/;
/** The notice of a name that is not an export file name. The name is not shown. */
export const IMPORT_NAME_TEXT = "That is not the name of an export file. Nothing was read.";
/** The notice of a name with no file in the export folder, or no export folder. */
export const IMPORT_MISSING_TEXT = "No export file has that name. Nothing was read.";
/** The notice of a file that this reader refuses: a link, a folder, a pipe, another owner, a group or other write bit, or a size over the limit. */
export const IMPORT_REFUSED_TEXT = "The file is not a private export file of this user, or it is too large. Nothing was read.";

/** The result of a file read. The bytes are passed to parseExportBytes; the notice is fixed text. */
export type ExportFileRead = { ok: true; bytes: Uint8Array } | { ok: false; notice: string };

/** One read at a position. The default is FileHandle.read; a test may pass its own to simulate a file that grew. */
export type ReadAt = (
  handle: FileHandle,
  buffer: Uint8Array,
  offset: number,
  length: number,
  position: number,
) => Promise<{ bytesRead: number }>;

const readFromHandle: ReadAt = (handle, buffer, offset, length, position) => handle.read(buffer, offset, length, position);

/**
 * Read one export file by its bare name from the export folder (a test passes its own folder). A missing file or a
 * missing folder gives IMPORT_MISSING_TEXT. Every other refusal gives IMPORT_REFUSED_TEXT, so no path or system detail
 * is shown. The folder is checked with lstat only: it is never made, changed or listed.
 */
export async function readExportFile(
  name: string,
  dir: string = defaultExportDir(),
  readAt: ReadAt = readFromHandle,
): Promise<ExportFileRead> {
  if (!IMPORT_NAME.test(name)) return { ok: false, notice: IMPORT_NAME_TEXT };
  const uid = process.getuid?.();
  try {
    const folder = await lstat(dir);
    if (!folder.isDirectory() || (uid !== undefined && folder.uid !== uid)) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    if ((folder.mode & 0o022) !== 0) return { ok: false, notice: IMPORT_REFUSED_TEXT };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: false, notice: IMPORT_MISSING_TEXT };
    return { ok: false, notice: IMPORT_REFUSED_TEXT };
  }
  let handle;
  try {
    handle = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: false, notice: IMPORT_MISSING_TEXT };
    return { ok: false, notice: IMPORT_REFUSED_TEXT };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    if (uid !== undefined && info.uid !== uid) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    if ((info.mode & 0o022) !== 0) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    if (info.size > IMPORT_MAX_BYTES) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    // One byte past the size is read. A file that grew since the check gives more bytes than its size, and is refused here.
    const limit = info.size + 1;
    const buffer = new Uint8Array(limit);
    let filled = 0;
    while (filled < limit) {
      const { bytesRead } = await readAt(handle, buffer, filled, limit - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > info.size) return { ok: false, notice: IMPORT_REFUSED_TEXT };
    return { ok: true, bytes: buffer.subarray(0, filled) };
  } catch {
    return { ok: false, notice: IMPORT_REFUSED_TEXT };
  } finally {
    await handle.close();
  }
}
