// Small shared pieces of the shell and the screens (ADR 0040 D2): a badge, a state card and a skeleton.
// The text is a fixed string or a SafeText child from the caller. The colours follow the system setting.
import { type JSX, Show } from "solid-js";
import { SafeText } from "./safe";

export type Tone = "warn" | "bad" | "neutral";
export type CardTone = "loading" | "empty" | "error";

const TONE: Record<Tone, string> = {
  warn: "border-amber-700 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-200",
  bad: "border-red-700 bg-red-50 dark:border-red-400 dark:bg-red-950",
  neutral: "border-gray-500 bg-gray-100 text-gray-900 dark:border-gray-400 dark:bg-gray-800 dark:text-gray-100",
};

/** A status word in a pill. The word is the text, so the state does not rest on colour alone. */
export function Badge(props: { tone: Tone; children: JSX.Element }) {
  // scan-ok: the children are a SafeText or a fixed label from the caller
  return <span class={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[props.tone]}`}>{props.children}</span>;
}

/**
 * A loading, empty or error state. The title and the body are fixed text or SafeText from the caller. An error
 * is announced (role alert), a loading state is a status. The action is a button built by the caller.
 */
export function StateCard(props: { tone: CardTone; heading: string; body?: string; action?: JSX.Element }) {
  const error = props.tone === "error";
  return (
    <div
      role={error ? "alert" : props.tone === "loading" ? "status" : undefined}
      data-state={props.tone}
      class={`flex flex-col items-center gap-3 rounded-xl border px-6 py-4 text-center ${
        error
          ? "border-red-700 bg-red-50 dark:border-red-400 dark:bg-red-950"
          : "border-gray-500 bg-white dark:border-gray-400 dark:bg-gray-900"
      }`}
    >
      <p class="text-base font-semibold">
        <SafeText value={props.heading} />
      </p>
      <Show when={props.body !== undefined}>
        <p class="max-w-prose text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={props.body ?? ""} />
        </p>
      </Show>
      <Show when={props.tone === "loading"}>
        <div class="w-full space-y-2">
          <Skeleton class="h-4 w-full" />
          <Skeleton class="h-4 w-full" />
        </div>
      </Show>
      {/* scan-ok: the action is a button the caller builds with fixed text */}
      {props.action}
    </div>
  );
}

/** A loading placeholder. It is decorative: the loading StateCard holds the words. */
export function Skeleton(props: { class: string }) {
  return (
    <div
      aria-hidden="true"
      class={`rounded bg-gray-100 dark:bg-gray-800 ${props.class}`}
    />
  );
}
