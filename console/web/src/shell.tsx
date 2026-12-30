// The shell of the console (ADR 0040 D2): the header with the section buttons, the one main landmark with the
// screen of the route, and the footer. The Investigator screen (the Connect view and the chat) stays mounted
// and is hidden when another screen shows, so its token and chat survive navigation.
import { createResource, lazy, Show, Suspense } from "solid-js";
import { ConnectView } from "./connect";
import { investigatorEnabled } from "./health";
import { createRoute, goTo, type Route } from "./route";
import { SafeText } from "./safe";
import { Badge, StateCard } from "./ui";

// ADR 0050 D6 (slice 21.22g): the three showcase screens load on demand, each from a fixed literal path.
// The Investigator stays in the entry chunk. While a chunk loads, the screen shows its own loading text
// (the same words the screen shows while its data loads).
const ReplayScreen = lazy(() => import("./replay-screen").then((m) => ({ default: m.ReplayScreen })));
const RunsScreen = lazy(() => import("./runs-screen").then((m) => ({ default: m.RunsScreen })));
const SecurityScreen = lazy(() => import("./security-screen").then((m) => ({ default: m.SecurityScreen })));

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
  // The server health says whether the Investigator routes are mounted. It is undefined while the probe runs,
  // so the nav button and the Investigator stay out until the answer is true. Any failure reads as false.
  const [investigator] = createResource(() => investigatorEnabled());
  const enabled = () => investigator() === true;
  // A disabled Investigator shows the Replay screen for #/investigator. The address is not rewritten: the scan
  // bans history replacement, and a new history entry would let the Back button bounce.
  const screen = () => {
    const wanted = route().screen;
    return wanted === "investigator" && investigator() === false ? "replay" : wanted;
  };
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
          <Show when={enabled()}>
            <NavButton to={{ screen: "investigator", id: null }} label="Investigator" active={screen() === "investigator"} />
          </Show>
        </nav>
      </header>
      <main id="main" class="min-h-0 flex-1 overflow-y-auto">
        <Show when={screen() === "replay"}>
          <Suspense fallback={<StateCard tone="loading" heading="Loading the replay windows." />}>
            <ReplayScreen route={route} />
          </Suspense>
        </Show>
        <Show when={screen() === "runs"}>
          <Suspense fallback={<StateCard tone="loading" heading="Loading the runs." />}>
            <RunsScreen route={route} />
          </Suspense>
        </Show>
        <Show when={screen() === "security"}>
          <Suspense fallback={<StateCard tone="loading" heading="Loading the security checks." />}>
            <SecurityScreen />
          </Suspense>
        </Show>
        <Show when={enabled()}>
          <div class="h-full" hidden={screen() !== "investigator"}>
            <ConnectView />
          </div>
        </Show>
      </main>
      <footer class="border-t border-gray-300 px-4 py-2 text-xs text-gray-700 dark:border-gray-700 dark:text-gray-300">
        Cerberus Console, served by the local server.{" "}
        <span>{/* scan-ok: the build-time version constant from vite.config.ts, not server text */}{__CERBERUS_VERSION__}</span>
      </footer>
    </div>
  );
}
