// The banner and the status bar (ADR 0040 D2). Every value is read from the store. The model label,
// the eval status and the error text are server text, so they go through SafeText.
import { Show } from "solid-js";
import { callMeterText, costMeterText, tokenMeterText, type ConsoleState } from "console-client-core";
import { SafeText } from "./safe";
import { modelOf, showsFakeBanner } from "./model-of";

/** The model calls one session may make. Source: MAX_MODEL_CALLS in console/cerberus_investigator/loop.py. */
export const MAX_MODEL_CALLS = 12;

export function Banner(props: { state: ConsoleState }) {
  return (
    <Show when={showsFakeBanner(props.state)}>
      <div role="note" class="rounded border-2 border-amber-600 px-3 py-2 text-center font-bold text-amber-800 dark:text-amber-300">
        FAKE MODEL - synthetic text only
      </div>
    </Show>
  );
}

export function StatusBar(props: { state: ConsoleState }) {
  const s = () => props.state;
  const label = () => modelOf(s())?.label ?? s().session.model ?? "none";
  const evalStatus = () => modelOf(s())?.eval_status ?? "-";
  const lastError = () => s().errors.at(-1)?.text ?? "none";
  // A note (code "ui-note") is not an error, so it has the "note:" label, not "error:" (B2). The terminal does the same.
  const lastIsNote = () => s().errors.at(-1)?.code === "ui-note";
  // Before the first turn no token count exists, so the meter says so instead of "- of - tokens" (B9).
  const tokenText = () =>
    s().session.turn === 0 ? "context: no turn yet" : tokenMeterText(s().context.lastInputTokens, s().context.limitTokens);
  return (
    <div class="flex flex-col gap-1 text-sm">
      <div class="flex flex-wrap gap-x-4 gap-y-1">
        <SafeText value={`status: ${s().session.status}`} />
        <SafeText value={`model: ${label()}`} />
        <SafeText value={`eval_status: ${evalStatus()}`} />
        <SafeText value={tokenText()} />
        <SafeText value={callMeterText(s().context.modelCalls, MAX_MODEL_CALLS)} />
        <SafeText value={costMeterText(modelOf(s())?.cost)} />
      </div>
      <SafeText value={lastIsNote() ? `note: ${lastError()}` : `error: ${lastError()}`} />
    </div>
  );
}
