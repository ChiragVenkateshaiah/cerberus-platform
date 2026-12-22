// A list of data rows (ADR 0040 D2, ADR 0041 D5) on Kobalte Listbox. One row is selected: it follows the
// keyboard focus (selectOnFocus) and starts with a leading marker, so the selection shows without colour.
// Up, Down, Home and End move it; Enter calls onSelect with its index; Escape calls onClose.
// Each row is data text: it goes through SafeText and is cut to one line.
// The keyboard cases for the Playwright spec (next task):
// - the first row is selected and has the marker;
// - Up and Down move the marker and stop at both ends (no wrap);
// - Home and End jump to the first and the last row;
// - Enter calls onSelect once with the marked row index, and an empty list calls nothing;
// - Escape calls onClose once, and focus returns to the opener;
// - a long row is cut to one line with "...", and the marker stays;
// - an empty list shows the fixed text (EMPTY_TEXT) and no marker;
// - a hostile row shows ESC and markup as text, and no script runs.
import { createSignal, Show } from "solid-js";
import * as Listbox from "@kobalte/core/listbox";
import { SafeText } from "./safe";

export const EMPTY_TEXT = "No items.";
/** The length in characters of one row. A longer row is cut with "...". */
export const ROW_CHARS = 200;

export interface ListRow {
  /** The index of the row as a string. The listbox needs a key. */
  key: string;
  /** The row text. Data text, shown through SafeText. */
  text: string;
}

/** A group heading (card 21.20p): a fixed label shown before the row with this index. It is not a row and never marked. */
export interface ListHeading {
  label: string;
  index: number;
}

/** A group of rows, as Kobalte takes it: the rows sit under the heading (its options). */
interface ListGroup {
  label: string;
  options: ListRow[];
}

export interface ListProps {
  /** The rows. Each one is data text. */
  rows: string[];
  /** Group headings, in row order. Without them the rows form one flat list. */
  headings?: readonly ListHeading[];
  /** The fixed text shown when there are no rows. */
  emptyText?: string;
  /** The id of the element that names the list (a heading in the screen). Set with the fixed names of the screen. */
  labelledBy: string;
  /** True when the list takes the focus on mount. The panel that holds the list sets it. */
  autoFocus?: boolean;
  /** Called with the index of the marked row when Enter is pressed. */
  onSelect: (index: number) => void;
  /** Called when Escape is pressed. */
  onClose: () => void;
  /** The marked row, when the screen owns the mark (the findings dialog keeps it across a detail). Without it the List keeps its own. */
  mark?: number;
  /** Called with the index of the row the mark moves to (a key or a click). */
  onMark?: (index: number) => void;
  /** Called with the index of a row that is clicked. Without it a click only selects, as before. */
  onActivate?: (index: number) => void;
}

export function List(props: ListProps) {
  const items = (): ListRow[] => props.rows.map((text, index) => ({ key: String(index), text }));
  // The rows with their headings: a row before the first heading stays at the top, the rest sit under their heading.
  const options = (): (ListRow | ListGroup)[] => {
    const heads = props.headings ?? [];
    if (heads.length === 0) return items();
    const out: (ListRow | ListGroup)[] = [];
    let group: ListGroup | undefined;
    for (const row of items()) {
      const head = heads.find((h) => h.index === Number(row.key));
      if (head !== undefined) {
        group = { label: head.label, options: [] };
        out.push(group);
      }
      if (group === undefined) out.push(row);
      else group.options.push(row);
    }
    return out;
  };
  // The marked row. The first row is marked at the start, unless the screen owns the mark.
  const [own, setOwn] = createSignal("0");
  const marked = () => (props.mark === undefined ? own() : String(props.mark));

  function selectedIndex(): number {
    return Number(marked());
  }

  return (
    <Show
      when={props.rows.length > 0}
      fallback={<SafeText value={props.emptyText ?? EMPTY_TEXT} />}
    >
      <Listbox.Root<ListRow, ListGroup>
        options={options()}
        optionValue="key"
        optionTextValue="text"
        optionGroupChildren="options"
        renderSection={(section) => (
          <Listbox.Section class="px-2 pt-2 font-semibold">
            <SafeText value={section.rawValue.label} />
          </Listbox.Section>
        )}
        selectionMode="single"
        disallowEmptySelection
        autoFocus={props.autoFocus}
        selectOnFocus
        aria-labelledby={props.labelledBy}
        value={[marked()]}
        onChange={(keys) => {
          const [first] = [...keys];
          if (first === undefined) return;
          setOwn(first);
          props.onMark?.(Number(first));
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            props.onSelect(selectedIndex());
          }
        }}
        renderItem={(item) => (
          <Listbox.Item
            item={item}
            class="flex cursor-default gap-2 px-2 py-1"
            onClick={props.onActivate === undefined ? undefined : () => props.onActivate?.(Number(item.rawValue.key))}
          >
            <span aria-hidden="true" class="w-3 shrink-0">
              <Listbox.ItemIndicator>&gt;</Listbox.ItemIndicator>
            </span>
            <Listbox.ItemLabel class="min-w-0">
              <SafeText value={item.rawValue.text} maxLines={1} maxChars={ROW_CHARS} />
            </Listbox.ItemLabel>
          </Listbox.Item>
        )}
      />
    </Show>
  );
}
