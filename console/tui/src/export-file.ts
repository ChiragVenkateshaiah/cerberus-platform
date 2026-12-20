// The export file of the terminal client (card 21.20c, owner default Q1). The text is written by this user only,
// under ~/.cerberus/exports: a folder this user owns, with no group or other write bit. A file is always new:
// the open uses O_EXCL and O_NOFOLLOW, so nothing is overwritten and no link is followed. Nothing is deleted.
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The most files the folder may hold. A new export is refused above this (the user deletes files). */
export const MAX_EXPORT_FILES = 100;
/** The folder as the notice shows it. The home folder is not printed. */
export const EXPORT_FOLDER_LABEL = "~/.cerberus/exports";
/** The notice when the folder holds MAX_EXPORT_FILES files. */
export const EXPORT_FOLDER_FULL_TEXT = `The export folder holds ${MAX_EXPORT_FILES} files. Delete some, then export again.`;
/** The name of an export file, before any collision suffix. Only the id prefix and the UTC stamp are in it. */
const EXPORT_FILE = /^cerberus-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.txt$/;
/** The suffixes tried after a name is taken: -2 to -9. */
const SUFFIXES = 8;

/** A refusal of the folder or the name. The notice is fixed text and is shown as it is. */
export class ExportFolderError extends Error {
  readonly notice: string;

  constructor(notice: string) {
    super(notice);
    this.notice = notice;
  }
}

/** The default folder: the home folder, then .cerberus/exports. There is no environment override. */
export function defaultExportDir(): string {
  return join(homedir(), ".cerberus", "exports");
}

/**
 * Make the folder if it is missing, and check it: a real directory (no link), owned by this user, and with no
 * group or other write bit. Its mode is set to 0700 when it is not already.
 */
async function ownedFolder(path: string): Promise<void> {
  const refused = new ExportFolderError("The export folder is not a private folder of this user. Nothing was saved.");
  try {
    await mkdir(path, { recursive: true, mode: 0o700 });
  } catch {
    throw refused;
  }
  const info = await lstat(path);
  const uid = process.getuid?.();
  if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) throw refused;
  if ((info.mode & 0o022) !== 0) {
    throw new ExportFolderError("The export folder can be written by others. Nothing was saved.");
  }
  if ((info.mode & 0o777) !== 0o700) await chmod(path, 0o700);
}

/**
 * Save the export text as a new file. `dir` is the folder (a test passes its own). Resolves to the saved name and
 * the folder label, for the notice. A name taken by another file gets the suffixes -2 to -9; after that, or when
 * the folder is full, the write is refused with a notice and nothing is written.
 */
export async function writeExport(name: string, text: string, dir: string = defaultExportDir()): Promise<string> {
  if (!EXPORT_FILE.test(name)) throw new ExportFolderError("Export failed. Nothing was saved.");
  await ownedFolder(dir);
  const entries = await readdir(dir);
  if (entries.length >= MAX_EXPORT_FILES) throw new ExportFolderError(EXPORT_FOLDER_FULL_TEXT);
  for (let n = 1; n <= SUFFIXES; n += 1) {
    const file = n === 1 ? name : name.replace(/\.txt$/, `-${n}.txt`);
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
    let handle;
    try {
      handle = await open(join(dir, file), flags, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw new ExportFolderError("Export failed. Nothing was saved.");
    }
    try {
      await handle.chmod(0o600);
      await handle.writeFile(text, "utf8");
    } finally {
      await handle.close();
    }
    return `${file} in ${EXPORT_FOLDER_LABEL}`;
  }
  throw new ExportFolderError("Export failed. Nothing was saved.");
}
