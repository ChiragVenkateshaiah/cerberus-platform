// The question, the stopped notice and the answer of the replay thread (ADR 0040 D2; ported from the React answer).
// Each number of the answer has a cite chip when its cite resolves to a cell that holds the stated value. The chip
// names its evidence through aria-labelledby (never aria-label with data). A number with no resolving cite says
// "unsupported" and has no button. The reported issuer says "unsupported" when no tool row names that issuer.
// Browser cases: e2e/replay.spec.ts.
import { For, Show } from "solid-js";

import {
  cellText,
  findingText,
  fmtText,
  fmtTime,
  isObject,
  issuerInEvidence,
  numbersOf,
  outcomeInfo,
  resolveCite,
  stepLabel,
  UNSUPPORTED,
  type Cite,
  type Rec,
  type Win,
} from "../lib/replay";
import { SafeText } from "../safe";

const NO_ANSWER = "No answer was recorded for this window.";
// The hover fill is only on the chip that is not pressed. On a pressed chip it would cover the pressed colours.
const CHIP = "rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold";
const CHIP_ON = "border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900";
const CHIP_OFF = "border-gray-500 bg-white hover:bg-gray-100 dark:border-gray-400 dark:bg-gray-900 dark:hover:bg-gray-800";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export function Question(props: { win: Win }) {
  return (
    <div data-kind="question" class="rounded-xl bg-gray-100 px-4 py-3 dark:bg-gray-800">
      <p class="text-xs font-semibold uppercase tracking-wider">Question</p>
      <p>
        <SafeText value={`Review the window from ${fmtTime(props.win.from)} to ${fmtTime(props.win.to)}.`} />
      </p>
    </div>
  );
}

export function Stopped(props: { win: Win }) {
  return (
    <div
      data-kind="stopped"
      role="group"
      aria-label="Stopped window"
      class="rounded-xl border border-amber-700 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-200"
    >
      <p class="text-xs font-semibold uppercase tracking-wide">Stopped</p>
      <p>
        <SafeText value={`The investigation stopped before an answer. Outcome: ${outcomeInfo(props.win).text}.`} />
      </p>
    </div>
  );
}

export function Answer(props: {
  win: Win;
  pressed: () => number | null;
  onChip: (at: number, cite: Cite) => void;
}) {
  const answer = props.win.answer;
  if (!isObject(answer)) {
    return (
      <div data-kind="answer" class="rounded-xl border border-gray-300 bg-white px-4 py-3 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <p class="text-xs font-semibold uppercase tracking-wide text-gray-700 dark:text-gray-300">Answer</p>
        <p>
          <SafeText value={NO_ANSWER} />
        </p>
      </div>
    );
  }
  const issuer = fmtText(answer.issuer);
  const noEvidence = typeof answer.issuer === "string" && !issuerInEvidence(props.win, answer.issuer);
  const nums = numbersOf(props.win);
  return (
    <div data-kind="answer" class="space-y-3 rounded-xl border border-gray-900 bg-white px-4 py-4 shadow-sm dark:border-gray-100 dark:bg-gray-900">
      <p class="text-xs font-semibold uppercase tracking-wide text-gray-700 dark:text-gray-300">Answer</p>
      <p>
        <SafeText value={fmtText(answer.note)} />
      </p>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-gray-100 p-3 text-sm dark:bg-gray-800">
        <dt class="text-gray-700 dark:text-gray-300">Finding</dt>
        <dd class="min-w-0 break-words">
          <SafeText value={findingText(props.win)} />
        </dd>
        <dt class="text-gray-700 dark:text-gray-300">Reported issuer</dt>
        <dd class="min-w-0 break-words">
          <SafeText value={noEvidence ? `${issuer} (${UNSUPPORTED})` : issuer} />
        </dd>
        <dt class="text-gray-700 dark:text-gray-300">Reported type</dt>
        <dd class="min-w-0 break-words">
          <SafeText value={fmtText(answer.type)} />
        </dd>
        <dt class="text-gray-700 dark:text-gray-300">Reported start</dt>
        <dd class="min-w-0 break-words">
          <SafeText value={fmtTime(answer.start)} />
        </dd>
      </dl>
      <Show when={nums.length > 0}>
        <h4 class="pt-1 text-sm font-semibold">Numbers in the answer</h4>
        <ul class="space-y-2 text-sm">
          {/* scan-ok: the child is a function of one number; its text goes through SafeText */}
          <For each={nums}>{(num, at) => <NumberRow win={props.win} num={num} at={at()} pressed={props.pressed} onChip={props.onChip} />}</For>
        </ul>
      </Show>
    </div>
  );
}

type RowProps = {
  win: Win;
  num: Rec;
  at: number;
  pressed: () => number | null;
  onChip: (at: number, cite: Cite) => void;
};

// One number of the answer. The chip shows the step label; its name is the sr-only text the chip points to.
function NumberRow(props: RowProps) {
  const cite = resolveCite(props.win, props.num);
  const nameId = `cite-name-${props.at}`;
  return (
    <li class="flex flex-wrap items-center gap-2">
      <span class="min-w-0 break-words">
        <SafeText value={`${fmtText(props.num.label)}: ${cellText(props.num.value)}`} />
      </span>
      <Show
        when={cite !== null}
        fallback={
          <span data-unsupported="true" class="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-900 dark:bg-red-950 dark:text-red-200">
            <SafeText value={UNSUPPORTED} />
          </span>
        }
      >
        <button
          type="button"
          aria-pressed={props.pressed() === props.at}
          aria-labelledby={nameId}
          onClick={() => cite !== null && props.onChip(props.at, cite)}
          class={`${CHIP} ${props.pressed() === props.at ? CHIP_ON : CHIP_OFF} ${FOCUS}`}
        >
          <SafeText value={cite === null ? "" : stepLabel(cite.step)} />
          <span id={nameId} class="sr-only">
            <SafeText value={cite === null ? "" : `Show evidence ${stepLabel(cite.step)} for number ${props.at + 1}`} />
          </span>
        </button>
      </Show>
    </li>
  );
}
