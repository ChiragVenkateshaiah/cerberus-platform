// The model switch of the web console (ADR 0040 D2, ADR 0041 D3). A Kobalte Select over the models of the
// store. A model label and its eval status are data and go through SafeText. Choosing a model sets it for
// the next session and the next turn (ConsoleSession.setModel); a turn already sent keeps its model.
// The keyboard cases for the Playwright spec (next task):
// - open: Enter or Space on the trigger opens the list, with the current model marked;
// - Up, Down, Home and End move through the models and stop at both ends;
// - Enter chooses the focused model, calls onChange once with its id, and closes the list;
// - Escape closes the list without a change, and focus returns to the trigger;
// - the trigger shows the chosen model label as text, and no colour is needed to see it;
// - a model list with no models shows the trigger with no value and opens no list;
// - a hostile label and eval status show ESC and markup as text, and no script runs.
import { createMemo } from "solid-js";
import * as Select from "@kobalte/core/select";
import type { Model } from "console-client-core";
import { SafeText } from "./safe";

/** One option of the Select. The key is the index of the model, so the model id never becomes a DOM key. */
interface ModelRow {
  key: string;
  label: string;
  model: Model;
}

/** The length in characters of a model label shown in the list. Longer text is cut with "...". */
export const LABEL_CHARS = 200;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
// The panel colours in light and dark mode. Text inherits the page colour, so the panel sets its own pair.
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";

export interface ModelSelectProps {
  /** The models of the store, in the order the server sends them. */
  models: Model[];
  /** The id of the chosen model, or null when none is chosen yet. */
  value: string | null;
  /** Called with the id of the model the user chose. */
  onChange: (id: string) => void;
  /** True when only one model is listed: the trigger shows it and cannot be opened. */
  disabled?: boolean;
}

export function ModelSelect(props: ModelSelectProps) {
  const rows = createMemo((): ModelRow[] =>
    props.models.map((model, index) => ({ key: String(index), label: model.label, model })),
  );
  const chosen = () => rows().find((row) => row.model.id === props.value) ?? null;
  return (
    <Select.Root<ModelRow>
      options={rows()}
      optionValue="key"
      optionTextValue="label"
      value={chosen()}
      disabled={props.disabled}
      onChange={(row) => {
        if (row) props.onChange(row.model.id);
      }}
      itemComponent={(item) => (
        <Select.Item item={item.item} class={`flex cursor-default gap-2 px-2 py-1 ${FOCUS}`}>
          <Select.ItemLabel>
            <SafeText
              value={`${item.item.rawValue.model.label}  ${item.item.rawValue.model.eval_status}`}
              maxLines={1}
              maxChars={LABEL_CHARS}
            />
          </Select.ItemLabel>
        </Select.Item>
      )}
    >
      <Select.Label class="text-sm font-medium">Model</Select.Label>
      <Select.Trigger id="model-trigger" class={`flex w-full items-center justify-between rounded border px-2 py-1 ${FOCUS}`}>
        <Select.Value<ModelRow>>
          {/* scan-ok: the label is data and is shown through SafeText */}
          {(state) => <SafeText value={state.selectedOption()?.label ?? ""} maxLines={1} maxChars={LABEL_CHARS} />}
        </Select.Value>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content class={`rounded border p-1 ${SURFACE}`}>
          <Select.Listbox class="flex flex-col" />
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
