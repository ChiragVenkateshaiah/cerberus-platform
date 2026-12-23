// The live-read policy (card 21.20g, slice 1; ADR 0039 D4, ADR 0041 D3). One table says which AWS view is live and
// what its ask-first dialog shows. Only `status` is live today. A live read runs once, after an explicit yes. There
// is no "always" and no "remember" choice (it would need an ADR). The table holds no state. No UI code lives here.
import type { AWS_COMMANDS } from "./api";
import type { AwsView } from "./api-schema.gen";
import { InputError } from "./errors";

/** One AWS view name, the same type as `api.ts` uses. */
export type AwsCommand = (typeof AWS_COMMANDS)[number];

/** The ask-first text of a live read. The web e2e checks this exact text (ADR 0039 D4). */
export const LIVE_CONFIRM_TEXT = "Live read, costs cents. Run?";
/** The title of the live read dialog. The web e2e checks this exact title. */
export const LIVE_TITLE = "Live status";
/** The refusal of a live read that has no confirm. The client sends no request with it. */
export const LIVE_NEEDS_CONFIRM_TEXT = "A live read needs confirm first.";
/** The source shown when a live view read no data (live off, or no data back). Both clients show this text. */
export const NOT_READ_SOURCE_TEXT = "not read (no live data on this server)";

/** The source to show for a view. A live view with no data was not read, so it never says "live". */
export function shownSource(view: Pick<AwsView, "source" | "available">): string {
  return view.source === "live" && !view.available ? NOT_READ_SOURCE_TEXT : view.source;
}

export interface LiveReadRow {
  /** True when the view reads AWS live. False when it reads recorded data. */
  live: boolean;
  /** The dialog or panel title. */
  title: string;
  /** The ask-first text. Empty for a recorded view, which asks nothing. */
  confirmText: string;
}

/** Every AWS view has one row. A name added to AWS_COMMANDS without a row fails the type check and the test. */
export const LIVE_READ_POLICY = {
  status: { live: true, title: LIVE_TITLE, confirmText: LIVE_CONFIRM_TEXT },
  runs: { live: false, title: "Runs", confirmText: "" },
  cost: { live: false, title: "Cost", confirmText: "" },
} satisfies Record<AwsCommand, LiveReadRow>;

export interface LiveReadChoice {
  needsConfirm: boolean;
  title: string;
  text: string;
  /** The focused button. Always "no": a live read runs only after an explicit yes. */
  defaultChoice: "no";
}

/** The one reader of the table. An unknown command throws, before any dialog or request. */
export function liveReadPolicy(command: AwsCommand): LiveReadChoice {
  if (!Object.prototype.hasOwnProperty.call(LIVE_READ_POLICY, command)) {
    throw new InputError("The command is not valid.");
  }
  const row: LiveReadRow = LIVE_READ_POLICY[command];
  return { needsConfirm: row.live, title: row.title, text: row.confirmText, defaultChoice: "no" };
}
