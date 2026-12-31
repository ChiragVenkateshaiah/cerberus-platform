// The client settings panel (ADR 0052 D2, slices ST2 and ST3b). It shows the Look and Layout rows of the catalogue, then
// Save and Reload from file. A change lasts for the run until Save writes it. The list keeps the keys, the focus and the
// selection; this file chooses the text of each row. It imports no file module: app.tsx calls the writer (ADR 0052 D4).
import { SETTINGS_CATALOGUE, type SettingRow } from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM } from "./colors";
import { List } from "./ui/list";

export const SETTINGS_TITLE = "Client settings";
/** The panel's note line when no file note is shown. It says what Save does (ADR 0052 D3). */
export const SETTINGS_NOTE = "Changes last for this run. Save writes them to the file. Escape closes.";
/** The theme row says that a theme change applies at the next start (ADR 0052 D2). The colours are set once, at start-up. */
export const THEME_NOTE = "applies at next start";
/** The last two rows of the list: Save writes the changes, Reload reads the file again and drops the run changes (D5). */
export const SAVE_ROW = "Save";
export const RELOAD_ROW = "Reload from file (drops unsaved changes)";
/** The value of each row, by its file name ("theme", "startSidebar", "startToolBlocks"). */
export type SettingValues = Readonly<Record<string, string>>;

/** The rows the panel shows: Look and Layout only. The Keys rows come in a later slice (ADR 0052 D1). */
export const PANEL_ROWS: readonly SettingRow[] = SETTINGS_CATALOGUE.filter((row) => row.section === "Look" || row.section === "Layout");

/** The next choice of a row after the current value. The last choice wraps to the first. An unknown value starts at the first choice. */
export function nextChoice(row: SettingRow, current: string | undefined): string {
  const choices = row.choices ?? [];
  if (choices.length === 0) return row.defaultText;
  const at = choices.indexOf(current ?? "");
  return choices[(at + 1) % choices.length];
}

/** The text of one row: its name, its value and a plain note. Values come from the catalogue only, never from the file text. */
export function rowText(row: SettingRow, values: SettingValues, baseline: SettingValues): string {
  const value = values[row.key] ?? row.defaultText;
  const changed = value !== (baseline[row.key] ?? row.defaultText);
  const notes: string[] = [];
  if (row.key === "theme") notes.push(THEME_NOTE);
  if (changed) notes.push("changed");
  const note = notes.length === 0 ? "" : `  (${notes.join(", ")})`;
  return `${row.key}  ${value}${note}`;
}

export interface SettingsPanelProps {
  /** The values shown now: the start values, with each change of this run. */
  values: SettingValues;
  /** The values at start-up, or at the last Save or Reload. A row that differs from it reads "(changed)". */
  baseline: SettingValues;
  /** Called with the row's name and its next value when Enter is pressed on a row. */
  onChoose: (key: string, next: string) => void;
  /** Called when Enter is pressed on the Save row. */
  onSave: () => void;
  /** Called when Enter is pressed on the Reload row. */
  onReload: () => void;
  /** The file note of the panel (the carry-over of console.json), or null. It is shown in place of the note line. */
  fileNote: string | null;
  /** The fixed line of the last Save or Reload, or null. */
  notice: string | null;
  /** Called when Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const items = () => [...PANEL_ROWS.map((row) => rowText(row, props.values, props.baseline)), SAVE_ROW, RELOAD_ROW];
  const choose = (index: number) => {
    if (index === PANEL_ROWS.length) {
      props.onSave();
      return;
    }
    if (index === PANEL_ROWS.length + 1) {
      props.onReload();
      return;
    }
    const row = PANEL_ROWS[index];
    if (row !== undefined) props.onChoose(row.key, nextChoice(row, props.values[row.key]));
  };
  return (
    <box flexDirection="column" flexShrink={0}>
      <SafeText value={SETTINGS_TITLE} fg={ACCENT} maxLines={1} />
      <List items={items()} onSelect={choose} onClose={props.onClose} />
      <SafeText value={props.fileNote ?? SETTINGS_NOTE} fg={DIM} maxLines={1} />
      {props.notice !== null ? <SafeText value={props.notice} fg={DIM} maxLines={1} /> : null}
    </box>
  );
}
