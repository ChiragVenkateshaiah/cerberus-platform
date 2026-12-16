// The shell of the console (ADR 0040 D2): the header with the section buttons, the one main landmark with the
// screen of the route, and the footer. The Investigator screen (the Connect view and the chat) stays mounted
// and is hidden when another screen shows, so its token and chat survive navigation.
import { Show } from "solid-js";
import { ConnectView } from "./connect";
import { createRoute, goTo, type Route } from "./route";
import { SafeText } from "./safe";
import { SecurityScreen } from "./security-screen";
import { Badge, StateCard } from "./ui";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

function NavButton(props: { to: Route; label: string; active: boolean }) {
  return (
    <button
      type="button"
      aria-current={props.active ? "page" : undefined}
      class={`rounded border px-3 py-1 ${FOCUS} ${
        props.active
          ? "border-gray-900 bg-gray-900 text-white hover:bg-gray-700 dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-gray-300"
          : "border-gray-500 hover:bg-gray-100 dark:border-gray-400 dark:hover:bg-gray-800"
      }`}
      onClick={() => goTo(props.to)}
    >
      <SafeText value={props.label} />
    </button>
  );
}

export function Shell() {
  const route = createRoute();
  const screen = () => route().screen;
  return (
    <div class="flex h-dvh flex-col">
      <header class="border-b border-gray-300 px-4 py-2 dark:border-gray-700">
        <div class="flex flex-wrap items-center gap-2">
          <p class="text-base font-semibold">Cerberus Console</p>
          <Badge tone="neutral">Synthetic data, recorded</Badge>
        </div>
        <nav aria-label="Console sections" class="mt-2 flex flex-wrap gap-2">
          <NavButton to={{ screen: "replay", id: null }} label="Replay" active={screen() === "replay"} />
          <NavButton to={{ screen: "runs", id: null }} label="Runs" active={screen() === "runs"} />
          <NavButton to={{ screen: "security", id: null }} label="Security" active={screen() === "security"} />
          <NavButton to={{ screen: "investigator", id: null }} label="Investigator" active={screen() === "investigator"} />
        </nav>
      </header>
      <main id="main" class="min-h-0 flex-1 overflow-y-auto">
        <Show when={screen() === "replay"}>
          <div class="mx-auto max-w-4xl p-4">
            <StateCard tone="empty" heading="Replay: coming next" body="This screen is built in a later step." />
          </div>
        </Show>
        <Show when={screen() === "runs"}>
          <div class="mx-auto max-w-4xl p-4">
            <StateCard tone="empty" heading="Runs: coming next" body="This screen is built in a later step." />
          </div>
        </Show>
        <Show when={screen() === "security"}>
          <SecurityScreen />
        </Show>
        <div class="h-full" hidden={screen() !== "investigator"}>
          <ConnectView />
        </div>
      </main>
      <footer class="border-t border-gray-300 px-4 py-2 text-xs text-gray-700 dark:border-gray-700 dark:text-gray-300">
        Cerberus Console, served by the local server.
      </footer>
    </div>
  );
}
