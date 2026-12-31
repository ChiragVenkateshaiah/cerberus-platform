// The writer of the client settings (ADR 0052 D4, slice ST3b). It is the only code that writes cli.json or cli.jsonc.
// app.tsx calls it, and only when the owner presses Enter on the Save row. Nothing else calls it. Linux and macOS only:
// Windows has no process.getuid, so the owner check refuses and Save is not offered there (ADR 0052 D4, U).
// The rules: a link, a foreign owner, a second link, a group or world write bit, a file over the cap, a file that
// is not valid UTF-8 and a file that the edit refuses are all refused, with one fixed line. The new text is written to a
// temp file in the same folder, then renamed over the target. The old bytes stay until the rename.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  chordId,
  chordText,
  type ChordAction,
  configDir,
  configFromRecord,
  DEFAULT_KEYMAP,
  DEFAULT_LEADER,
  DEFAULT_SIDEBAR,
  DEFAULT_THEME,
  DEFAULT_TOOL_BLOCKS,
  EDIT_REFUSED_TEXT,
  editSettings,
  KEY_ACTIONS,
  loadCliConfig,
  MAX_CONFIG_BYTES,
  parseChord,
  parseJsonc,
  parseKeymap,
  parseLeader,
  readSettingsFile,
  SETTINGS_CATALOGUE,
  secretName,
  type CliConfigLoad,
  type ConsoleConfig,
  type SettingChange,
} from "console-client-core";

type Env = Readonly<Record<string, string | undefined>>;

const CLI_JSON = "cli.json";
const CLI_JSONC = "cli.jsonc";
const OLD_FOLDER = ".cerberus";
const OLD_NAME = "console.json";
/** The text of a new file before its changes: an empty object on two lines, so the edit puts members on their own lines. */
const EMPTY_OBJECT = "{\n}\n";

/** The fixed lines of the save. None holds a path, a key value or file content (ADR 0052 D4, step 10). */
export const FOLDER_TEXT = "The settings folder is not a private folder of this user. Nothing was saved.";
export const BOTH_SAVE_TEXT = "cli.json and cli.jsonc are both present. Remove one. Nothing was saved.";
export const CHANGED_TEXT = "The file changed after the panel opened. Nothing was saved. Reopen the panel.";
export const WRITE_FAILED_TEXT = "The save failed. Nothing was saved.";
export const NOTHING_TEXT = "No change to save.";
export const RELOADED_TEXT = "Reloaded from the file. Unsaved changes were dropped.";
export const CARRY_NOTE = "Settings from console.json will be copied.";
export const CARRY_REFUSED_NOTE = "console.json cannot be copied. Nothing is carried over.";
/** The line after a save. The theme applies at the next start (ADR 0052 D2). */
export function savedText(name: string): string {
  return `Saved to ${name}. A theme change applies at next start.`;
}
/** The line when a target file cannot be read safely. The file name only. */
function notSafeText(name: string): string {
  return `${name} cannot be read safely. Nothing was saved.`;
}

/** The file as it was when the panel opened. A refused baseline carries its own fixed line. */
export type FileBaseline =
  | { readonly kind: "absent" }
  | { readonly kind: "file"; readonly name: string; readonly hash: string }
  | { readonly kind: "refused"; readonly notice: string };

/** The result of a save. saved is false for a refusal and for "nothing to save". */
export interface SaveResult {
  readonly saved: boolean;
  readonly notice: string;
}

/** What a save needs: the folder, the home folder, the changes of this run and the baseline from the panel opening. */
export interface SaveInput {
  readonly dir: string;
  readonly home: string;
  readonly changes: readonly SettingChange[];
  readonly baseline: FileBaseline;
}

/** The carry-over of the old file (ADR 0052 D9): its changes and the note the panel shows. */
export interface CarryOver {
  readonly changes: readonly SettingChange[];
  readonly note: string | null;
}

/** The calls the writer makes to the file system. A test replaces one to force a failure or a foreign owner. */
export interface FileOps {
  lstat(path: string): Stats;
  fstat(fd: number): Stats;
  open(path: string, flags: number, mode?: number): number;
  read(fd: number, buffer: Buffer, offset: number): number;
  write(fd: number, bytes: Uint8Array): void;
  fsync(fd: number): void;
  rename(from: string, to: string): void;
  unlink(path: string): void;
  mkdir(path: string, mode: number): void;
  close(fd: number): void;
  uid(): number | undefined;
}

const REAL_OPS: FileOps = {
  lstat: (path) => lstatSync(path),
  fstat: (fd) => fstatSync(fd),
  open: (path, flags, mode) => openSync(path, flags, mode),
  read: (fd, buffer, offset) => readSync(fd, buffer, offset, buffer.length - offset, null),
  write: (fd, bytes) => {
    let done = 0;
    while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done);
  },
  fsync: (fd) => fsyncSync(fd),
  rename: (from, to) => renameSync(from, to),
  unlink: (path) => unlinkSync(path),
  mkdir: (path, mode) => mkdirSync(path, { mode }),
  close: (fd) => closeSync(fd),
  uid: () => process.getuid?.(),
};

/** A refusal of the save. The notice is fixed text. */
class SaveRefusal extends Error {
  readonly notice: string;

  constructor(notice: string) {
    super(notice);
    this.notice = notice;
  }
}

/** What the target looks like now: no file, one readable file (its name and bytes), or a refusal with its line. */
type Target = { kind: "absent" } | { kind: "file"; name: string; bytes: Buffer } | { kind: "refused"; notice: string };

/** The sha256 of the bytes, in hex. The baseline keeps only this, never the text. */
function hashOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The settings folder and the old file's folder. They come from the same rules as the loader (cli-config). */
export function defaultDir(env: Env = process.env, home: string = homedir()): string {
  return configDir(env, home);
}

/**
 * Read a settings file as bytes, with the S2 rules: no link, a regular file of this user, one link, no group or other
 * write bit, at most the cap. Returns null when the file is not safe to read. The bytes are copied out of the buffer.
 */
function readBytes(path: string, io: FileOps): Buffer | null {
  let fd: number;
  try {
    fd = io.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = io.fstat(fd);
    const uid = io.uid();
    const safe = info.isFile() && uid !== undefined && info.uid === uid && info.nlink <= 1 && (info.mode & 0o022) === 0;
    if (!safe || info.size > MAX_CONFIG_BYTES) return null;
    // One byte more than the cap, so a file over the cap is seen as over it.
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let total = 0;
    for (;;) {
      const count = io.read(fd, buffer, total);
      if (count === 0) break;
      total += count;
      if (total > MAX_CONFIG_BYTES) return null;
    }
    return Buffer.from(buffer.subarray(0, total));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** True when a name exists. A lookup error other than "no such file" counts as present: the read then refuses it. */
function present(path: string, io: FileOps): boolean {
  try {
    io.lstat(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/** The target now: cli.json or cli.jsonc in the folder. Both present is a refusal (ADR 0052 D4, step 1). */
function readTarget(dir: string, io: FileOps): Target {
  const json = present(join(dir, CLI_JSON), io);
  const jsonc = present(join(dir, CLI_JSONC), io);
  if (json && jsonc) return { kind: "refused", notice: BOTH_SAVE_TEXT };
  if (!json && !jsonc) return { kind: "absent" };
  const name = json ? CLI_JSON : CLI_JSONC;
  const bytes = readBytes(join(dir, name), io);
  if (bytes === null) return { kind: "refused", notice: notSafeText(name) };
  return { kind: "file", name, bytes };
}

/** The lstat of a path, or null when the path does not exist. Another error is a folder refusal. */
function lstatOrNull(path: string, io: FileOps): Stats | null {
  try {
    return io.lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new SaveRefusal(FOLDER_TEXT);
  }
}

/** A real folder of this user with no group or other write bit (ADR 0052 D4, step 3). */
function privateFolder(info: Stats, io: FileOps): boolean {
  const uid = io.uid();
  return info.isDirectory() && uid !== undefined && info.uid === uid && (info.mode & 0o022) === 0;
}

/**
 * The folder check (ADR 0052 D4, step 3). The first existing folder up from the settings folder must be a private folder
 * of this user. When the settings folder exists, its parent must be one too. Higher ancestors are not checked. At most two
 * missing levels are made, mode 0700. An existing mode is never changed.
 */
function checkFolder(dir: string, io: FileOps): void {
  const missing: string[] = [];
  let at = dir;
  let info = lstatOrNull(at, io);
  while (info === null) {
    if (missing.length >= 2) throw new SaveRefusal(FOLDER_TEXT);
    missing.push(at);
    const up = dirname(at);
    if (up === at) throw new SaveRefusal(FOLDER_TEXT);
    at = up;
    info = lstatOrNull(at, io);
  }
  if (!privateFolder(info, io)) throw new SaveRefusal(FOLDER_TEXT);
  if (missing.length === 0) {
    const parent = lstatOrNull(dirname(dir), io);
    if (parent === null || !privateFolder(parent, io)) throw new SaveRefusal(FOLDER_TEXT);
  }
  for (const path of missing.reverse()) io.mkdir(path, 0o700);
}

/** True when the target now is the target at the baseline: the same name and the same bytes, or no file on both sides. */
function sameTarget(baseline: FileBaseline, now: Target): boolean {
  if (baseline.kind === "absent") return now.kind === "absent";
  if (baseline.kind === "file") return now.kind === "file" && now.name === baseline.name && hashOf(now.bytes) === baseline.hash;
  return false;
}

/** The changes of the old file, when it is read: catalogue keys that differ from their defaults (ADR 0052 D9). */
function changesFrom(config: ConsoleConfig): SettingChange[] {
  const out: SettingChange[] = [];
  if (config.theme !== DEFAULT_THEME) out.push({ key: "theme", value: config.theme });
  if (config.startSidebar !== (DEFAULT_SIDEBAR === "shown")) out.push({ key: "startSidebar", value: config.startSidebar ? "shown" : "hidden" });
  if (config.startToolBlocks !== DEFAULT_TOOL_BLOCKS) out.push({ key: "startToolBlocks", value: config.startToolBlocks });
  for (const action of KEY_ACTIONS) {
    const chord = config.keys[action];
    if (chordId(chord) !== chordId(DEFAULT_KEYMAP[action])) out.push({ key: `keys.${action}`, value: chordText(chord) });
  }
  if (chordId(config.leader) !== chordId(DEFAULT_LEADER)) out.push({ key: "keys.leader", value: chordText(config.leader) });
  return out;
}

const NONE: CarryOver = { changes: [], note: null };
const REFUSED: CarryOver = { changes: [], note: CARRY_REFUSED_NOTE };

/**
 * The carry-over of console.json (ADR 0052 D9). Only catalogue keys are copied. A refused file or a file with a secret
 * key gives no changes and a note. The old file is read only; it is never changed.
 */
export function carryOver(home: string): CarryOver {
  const file = readSettingsFile(join(home, OLD_FOLDER, OLD_NAME));
  if (file.status === "missing") return NONE;
  if (file.status !== "ok") return REFUSED;
  let value: unknown;
  try {
    value = parseJsonc(file.text);
  } catch {
    return REFUSED;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return REFUSED;
  if (secretName(value) !== null) return REFUSED;
  const changes = changesFrom(configFromRecord(value as Record<string, unknown>));
  return { changes, note: changes.length > 0 ? CARRY_NOTE : null };
}

/** The changes of a new file: the carry-over, then this run's changes. This run's value wins on the same key. */
function mergeChanges(carried: readonly SettingChange[], changes: readonly SettingChange[]): SettingChange[] {
  const byKey = new Map<string, SettingChange>();
  for (const change of [...carried, ...changes]) byKey.set(change.key, change);
  return [...byKey.values()];
}

/**
 * Write the text to a temp file in the same folder, then rename it over the target (ADR 0052 D4, steps 8 and 9). The
 * temp name has 64 random bits, is created with O_EXCL and O_NOFOLLOW, and has mode 0600. The target is compared with
 * the baseline again before the rename. Our temp file is removed on every failure. A temp file we did not create is never removed.
 */
function writeAtomically(dir: string, name: string, bytes: Buffer, baseline: FileBaseline, io: FileOps): void {
  const target = join(dir, name);
  const temp = join(dir, `.cli-${randomBytes(8).toString("hex")}.tmp`);
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  let fd: number;
  try {
    fd = io.open(temp, flags, 0o600);
  } catch {
    throw new SaveRefusal(WRITE_FAILED_TEXT);
  }
  let renamed = false;
  try {
    fchmodSync(fd, 0o600);
    io.write(fd, bytes);
    io.fsync(fd);
    const opened = fd;
    fd = -1;
    io.close(opened);
    if (!sameTarget(baseline, readTarget(dir, io))) throw new SaveRefusal(CHANGED_TEXT);
    io.rename(temp, target);
    renamed = true;
  } catch (error) {
    if (error instanceof SaveRefusal) throw error;
    throw new SaveRefusal(WRITE_FAILED_TEXT);
  } finally {
    if (fd !== -1) {
      try {
        io.close(fd);
      } catch {
        // The descriptor is unusable. The temp file is still removed below, so a close error cannot skip it.
      }
    }
    if (!renamed) {
      try {
        io.unlink(temp);
      } catch {
        // The temp file is ours and is gone already, or it could not be removed. Nothing else is touched.
      }
    }
  }
  // The folder sync is best effort: the rename is done, and the old bytes are no longer on the target.
  try {
    const folder = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(folder);
    } finally {
      closeSync(folder);
    }
  } catch {
    // Not every system can sync a folder. The file itself was synced before the rename.
  }
}

/** The save, without the last catch. Each refusal throws a SaveRefusal; a result is the notice of a saved file. */
function commit(input: SaveInput, io: FileOps): SaveResult {
  if (input.baseline.kind === "refused") throw new SaveRefusal(input.baseline.notice);
  checkFolder(input.dir, io);
  const now = readTarget(input.dir, io);
  if (now.kind === "refused") throw new SaveRefusal(now.notice);
  if (!sameTarget(input.baseline, now)) throw new SaveRefusal(CHANGED_TEXT);
  const carried = now.kind === "absent" ? carryOver(input.home).changes : [];
  if (input.changes.length === 0 && carried.length === 0) return { saved: false, notice: NOTHING_TEXT };
  const name = now.kind === "file" ? now.name : CLI_JSON;
  // The edit runs on the bytes that were compared above. A new file starts from an empty object on two lines.
  const source = now.kind === "file" ? now.bytes : Buffer.from(EMPTY_OBJECT, "utf8");
  const edit = editSettings(source, now.kind === "file" ? input.changes : mergeChanges(carried, input.changes));
  if (!edit.ok) throw new SaveRefusal(EDIT_REFUSED_TEXT);
  writeAtomically(input.dir, name, Buffer.from(edit.text, "utf8"), input.baseline, io);
  return { saved: true, notice: savedText(name) };
}

/**
 * Save the changes of this run (ADR 0052 D4). Only the owner's Save row calls it. It never throws: a failure is a
 * refusal with a fixed line. Tests pass their own folder and, for a fault test, their own file calls.
 */
export function saveSettings(input: SaveInput, ops: Partial<FileOps> = {}): SaveResult {
  const io: FileOps = { ...REAL_OPS, ...ops };
  try {
    return commit(input, io);
  } catch (error) {
    if (error instanceof SaveRefusal) return { saved: false, notice: error.notice };
    return { saved: false, notice: WRITE_FAILED_TEXT };
  }
}

/** Read the target when the panel opens (ADR 0052 D4, step 2). It keeps a hash of the bytes, or "absent". */
export function readBaseline(dir: string, ops: Partial<FileOps> = {}): FileBaseline {
  const io: FileOps = { ...REAL_OPS, ...ops };
  const now = readTarget(dir, io);
  if (now.kind === "absent") return { kind: "absent" };
  if (now.kind === "refused") return { kind: "refused", notice: now.notice };
  return { kind: "file", name: now.name, hash: hashOf(now.bytes) };
}

/**
 * The catalogue keys the settings file holds, read when the panel opens: "theme", "keys.palette" and so on (ADR 0052 D3,
 * "set in file"). Empty when there is no file, or the file is refused or does not parse. Nothing is written.
 */
export function presentKeys(dir: string, ops: Partial<FileOps> = {}): string[] {
  const io: FileOps = { ...REAL_OPS, ...ops };
  const now = readTarget(dir, io);
  if (now.kind !== "file") return [];
  let root: unknown;
  try {
    root = parseJsonc(now.bytes.toString("utf8"));
  } catch {
    return [];
  }
  if (typeof root !== "object" || root === null || Array.isArray(root)) return [];
  const members = root as Record<string, unknown>;
  const keysObject = members.keys;
  const inKeys = typeof keysObject === "object" && keysObject !== null && !Array.isArray(keysObject) ? (keysObject as Record<string, unknown>) : {};
  // The keys the loader keeps (parseKeymap and parseLeader, as cli-config reads them). A key it drops does not read "set in file".
  const keymap = parseKeymap(inKeys);
  const leader = parseLeader(Object.prototype.hasOwnProperty.call(inKeys, "leader") ? inKeys.leader : undefined, keymap);
  return SETTINGS_CATALOGUE.filter((row) => {
    if (!row.key.startsWith("keys.")) return Object.prototype.hasOwnProperty.call(members, row.key);
    const name = row.key.slice("keys.".length);
    if (!Object.prototype.hasOwnProperty.call(inKeys, name)) return false;
    const effective = name === "leader" ? leader : keymap[name as ChordAction];
    const chord = parseChord(inKeys[name]);
    return chord !== null && chordId(chord) === chordId(effective);
  }).map((row) => row.key);
}

/** The four calls of the panel: open it, save, reload and the carry-over note. A test passes its own (a spy). */
export interface SettingsFiles {
  /** The baseline, the carry-over note and the keys the file holds, read when the panel opens. */
  open(): { baseline: FileBaseline; note: string | null; present?: readonly string[] };
  /** Save the changes. Called only from the Save row. */
  save(changes: readonly SettingChange[], baseline: FileBaseline): SaveResult;
  /** Read the settings again, as at start-up. */
  reload(): CliConfigLoad;
}

/** The files of this user: the settings folder under $XDG_CONFIG_HOME or the home folder, and the old file under home. */
export function liveSettingsFiles(env: Env = process.env, home: string = homedir()): SettingsFiles {
  const dir = defaultDir(env, home);
  return {
    open: () => {
      const baseline = readBaseline(dir);
      return { baseline, note: baseline.kind === "absent" ? carryOver(home).note : null, present: presentKeys(dir) };
    },
    save: (changes, baseline) => saveSettings({ dir, home, changes, baseline }),
    reload: () => loadCliConfig({ env, home }),
  };
}
