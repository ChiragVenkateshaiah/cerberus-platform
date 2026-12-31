// The client settings panel (ADR 0052 D2, slices ST2, ST3b and ST4). It shows the Look, Layout and Keys rows of the
// catalogue, then Save, Undo changes and Reload from file. A change lasts for the run until Save writes it. The list keeps
// the keys, the focus and the selection; this file chooses the text of each row. A key row takes its chord by capture
// (settings-keys.ts). It imports no file module: app.tsx calls the writer (ADR 0052 D4).
import { createSignal } from "solid-js";
import { SETTINGS_CATALOGUE, type SettingRow } from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM } from "./colors";
import { List, type ListKey } from "./ui/list";
import { CAPTURE_TEXT, type CaptureInput } from "./settings-keys";

export const SETTINGS_TITLE = "Client settings";
/** The panel's note line when no file note is shown. It says what Save does (ADR 0052 D3). */
export const SETTINGS_NOTE = "Changes last for this run. Save writes them to the file. Escape closes.";
/** The theme row says that a theme change applies at the next start (ADR 0052 D2). The colours are set once, at start-up. */
export const THEME_NOTE = "applies at next start";
/** A row whose key is in the settings file when the panel opened (ADR 0052 D3). */
export const SET_IN_FILE_NOTE = "set in file";
/** The last three rows of the list: Save writes the changes, Undo drops them, Reload reads the file again (D2, D5). */
export const SAVE_ROW = "Save";
export const UNDO_ROW = "Undo changes";
export const RELOAD_ROW = "Reload from file (drops unsaved changes)";
/** The line after Undo. Undo reads no file and writes nothing (ADR 0052 D2). */
export const UNDO_TEXT = "Unsaved changes were dropped. The file was not read.";
/** The value of each row, by its file name ("theme", "startSidebar", "keys.palette"). */
export type SettingValues = Readonly<Record<string, string>>;

/** The rows the panel shows: Look, Layout and Keys, in catalogue order (ADR 0052 D1, D2). */
export const PANEL_ROWS: readonly SettingRow[] = SETTINGS_CATALOGUE;

/** The next choice of a row after the current value. The last choice wraps to the first. An unknown value starts at the first choice. */
export function nextChoice(row: SettingRow, current: string | undefined): string {
  const choices = row.choices ?? [];
  if (choices.length === 0) return row.defaultText;
  const at = choices.indexOf(current ?? "");
  return choices[(at + 1) % choices.length];
}

/** The text of one row: its name, its value and a plain note. Values come from the catalogue only, never from the file text. */
export function rowText(row: SettingRow, values: SettingValues, baseline: SettingValues, inFile = false): string {
  const value = values[row.key] ?? row.defaultText;
  const changed = value !== (baseline[row.key] ?? row.defaultText);
  const notes: string[] = [];
  if (row.key === "theme") notes.push(THEME_NOTE);
  if (changed) notes.push("changed");
  if (inFile) notes.push(SET_IN_FILE_NOTE);
  const note = notes.length === 0 ? "" : `  (${notes.join(", ")})`;
  return `${row.key}  ${value}${note}`;
}

export interface SettingsPanelProps {
  /** The values shown now: the start values, with each change of this run. */
  values: SettingValues;
  /** The values at start-up, or at the last Save or Reload. A row that differs from it reads "(changed)". */
  baseline: SettingValues;
  /** The catalogue keys the settings file holds, read when the panel opened. A row of one reads "(set in file)". */
  inFile?: readonly string[];
  /** Called with the row's name and its next value when Enter is pressed on a Look or Layout row. */
  onChoose: (key: string, next: string) => void;
  /** Called with a key row's name and the next key press, or null when Escape ends the capture (ADR 0052 D2). */
  onChord: (key: string, input: CaptureInput | null) => void;
  /** Called when Enter is pressed on the Save row. */
  onSave: () => void;
  /** Called when Enter is pressed on the Undo row. */
  onUndo: () => void;
  /** Called when Enter is pressed on the Reload row. */
  onReload: () => void;
  /** The file note of the panel (the carry-over of console.json), or null. It is shown in place of the note line. */
  fileNote: string | null;
  /** The fixed line of the last Save, Undo or Reload, or null. */
  notice: string | null;
  /** Called when Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function SettingsPanel(props: SettingsPanelProps) {
  // The key row that waits for its chord, or null. While it waits, the list takes no key (ADR 0052 D2).
  const [capturing, setCapturing] = createSignal<string | null>(null);
  const items = () => [...PANEL_ROWS.map((row) => rowText(row, props.values, props.baseline, (props.inFile ?? []).includes(row.key))), SAVE_ROW, UNDO_ROW, RELOAD_ROW];
  const choose = (index: number) => {
    if (index === PANEL_ROWS.length) {
      props.onSave();
      return;
    }
    if (index === PANEL_ROWS.length + 1) {
      props.onUndo();
      return;
    }
    if (index === PANEL_ROWS.length + 2) {
      props.onReload();
      return;
    }
    const row = PANEL_ROWS[index];
    if (row === undefined) return;
    if (row.section === "Keys") {
      setCapturing(row.key);
      return;
    }
    props.onChoose(row.key, nextChoice(row, props.values[row.key]));
  };
  // The capture takes the next key press. Escape ends it without a change. Ctrl+C closes the panel, with no change and
  // nothing written (ADR 0052 D2).
  const takeKey = (key: ListKey): boolean => {
    const row = capturing();
    if (row === null) return false;
    setCapturing(null);
    if (key.ctrl && key.name === "c") props.onClose();
    else if (key.name === "escape") props.onChord(row, null);
    else props.onChord(row, { name: key.name, ctrl: key.ctrl, alt: key.meta, shift: key.shift });
    return true;
  };
  return (
    <box flexDirection="column" flexShrink={0}>
      <SafeText value={SETTINGS_TITLE} fg={ACCENT} maxLines={1} />
      <List items={items()} onSelect={choose} onClose={props.onClose} onKey={takeKey} />
      <SafeText value={capturing() !== null ? CAPTURE_TEXT : (props.fileNote ?? SETTINGS_NOTE)} fg={DIM} maxLines={1} />
      {props.notice !== null ? <SafeText value={props.notice} fg={DIM} maxLines={1} /> : null}
    </box>
  );
}
