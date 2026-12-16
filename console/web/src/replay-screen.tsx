// The Replay screen (ADR 0040 D2; ported from the React replay screen). It loads the window list from /api/runs each
// time the screen opens, then the window that the route names. A window in the route counts only when the loaded
// list names it. Phone width shows the Windows and Replay views as tabs; wider screens show both side by side.
// Every sentence is a fixed text in this file or in the parts under replay/, or SafeText. The route is written
// through goTo in route.ts only.
// Browser cases: e2e/replay.spec.ts.
import { type Accessor, createEffect, createMemo, createSignal, Match, on, onCleanup, onMount, Switch } from "solid-js";

import type { Win } from "./lib/replay";
import { LOAD_FAILED, loadReplay, loadRuns, type Runs } from "./recorded-api";
import { goTo, type Route } from "./route";
import { SafeText } from "./safe";
import { Hero } from "./replay/hero";
import { Library } from "./replay/library";
import { Player } from "./replay/player";
import { StateCard } from "./ui";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;
const TAB = `rounded border px-3 py-1 text-sm ${FOCUS}`;
const TAB_ON = "border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900";
const TAB_OFF = "border-gray-500 hover:bg-gray-100 dark:border-gray-400 dark:hover:bg-gray-800";
const LOAD_HELP = "The local server holds the recorded data. Check that it is running, then try again.";
const RETRY = "Try again";
const LOADING_WINDOWS = "Loading the replay windows.";
const LOADING_REPLAY = "Loading the replay.";
const NOT_IN_LIST = "That window is not in the loaded list.";

type Load<T> = { kind: "idle" } | { kind: "loading" } | { kind: "error" } | { kind: "ready"; value: T };

export function ReplayScreen(props: { route: Accessor<Route> }) {
  const [list, setList] = createSignal<Load<Runs>>({ kind: "loading" });
  const [win, setWin] = createSignal<Load<Win>>({ kind: "idle" });
  const [tab, setTab] = createSignal("replay");
  const [focusHeading, setFocusHeading] = createSignal(false);
  // Only the newest load of each kind may set the screen. A load that ends after the screen closed is dropped.
  let listRequest = 0;
  let winRequest = 0;

  function loadList(): void {
    const request = ++listRequest;
    setList({ kind: "loading" });
    loadRuns().then(
      (value) => {
        if (request === listRequest) setList({ kind: "ready", value });
      },
      () => {
        if (request === listRequest) setList({ kind: "error" });
      },
    );
  }

  function loadWin(id: string): void {
    const request = ++winRequest;
    setWin({ kind: "loading" });
    loadReplay(id).then(
      (value) => {
        if (request === winRequest) setWin({ kind: "ready", value });
      },
      () => {
        if (request === winRequest) setWin({ kind: "error" });
      },
    );
  }

  const runs = (): Runs | null => {
    const l = list();
    return l.kind === "ready" ? l.value : null;
  };
  const windows = (): Win[] | null => runs()?.windows ?? null;
  const readyWin = (): Win | null => {
    const w = win();
    return w.kind === "ready" ? w.value : null;
  };
  const firstId = (): string | null => {
    const first = windows()?.[0];
    return first === undefined ? null : String(first.id);
  };

  // The route id counts only when the loaded list names it.
  const selected = createMemo((): string | null => {
    const id = props.route().id;
    const ws = windows();
    if (id === null || ws === null) return null;
    return ws.some((w) => w.id === id) ? id : null;
  });

  createEffect(
    on(selected, (id) => {
      if (id === null) {
        ++winRequest;
        setWin({ kind: "idle" });
      } else {
        loadWin(id);
      }
    }),
  );

  // A window in the route on load, or on back and forward, shows the player on a phone.
  createEffect(on(selected, (id) => setTab(id === null ? "windows" : "replay"), { defer: true }));

  onMount(loadList);
  onCleanup(() => {
    listRequest += 1;
    winRequest += 1;
  });

  const open = (next: string | null) => {
    setFocusHeading(next !== null);
    goTo({ screen: "replay", id: next });
    setTab(next === null ? "windows" : "replay");
  };

  const failed = () => list().kind === "error" || win().kind === "error";
  const notFound = () =>
    props.route().invalid === true ||
    (props.route().id !== null && list().kind === "ready" && selected() === null);

  const retry = () => {
    if (list().kind === "error") {
      loadList();
      return;
    }
    const id = selected();
    if (id !== null) loadWin(id);
  };

  return (
    <div class="mx-auto w-full max-w-5xl space-y-4 p-4 md:grid md:grid-cols-[18rem_minmax(0,1fr)] md:items-start md:gap-6">
      <div role="group" aria-label="Console views" class="flex gap-2 md:hidden">
        <button type="button" aria-pressed={tab() === "windows"} class={`${TAB} ${tab() === "windows" ? TAB_ON : TAB_OFF}`} onClick={() => setTab("windows")}>
          Windows
        </button>
        <button type="button" aria-pressed={tab() === "replay"} class={`${TAB} ${tab() === "replay" ? TAB_ON : TAB_OFF}`} onClick={() => setTab("replay")}>
          Replay
        </button>
      </div>
      <div class={`min-w-0 md:block ${tab() === "windows" ? "" : "hidden"}`}>
        <Switch fallback={<StateCard tone="loading" heading={LOADING_WINDOWS} />}>
          <Match when={windows()}>
            <Library windows={windows() ?? []} selected={selected} onOpen={(id) => open(id)} />
          </Match>
          <Match when={list().kind === "error"}>
            <p class="text-sm text-gray-700 dark:text-gray-300">
              <SafeText value={LOAD_FAILED} />
            </p>
          </Match>
        </Switch>
      </div>
      <div class={`min-w-0 md:block ${tab() === "replay" ? "" : "hidden"}`}>
        <Switch fallback={<StateCard tone="loading" heading={LOADING_REPLAY} />}>
          <Match when={failed()}>
            <StateCard
              tone="error"
              heading={LOAD_FAILED}
              body={LOAD_HELP}
              action={
                <button type="button" class={BUTTON} onClick={() => retry()}>
                  <SafeText value={RETRY} />
                </button>
              }
            />
          </Match>
          <Match when={notFound()}>
            <StateCard tone="empty" heading={NOT_IN_LIST} />
          </Match>
          <Match when={list().kind === "loading" && props.route().id !== null}>
            <StateCard tone="loading" heading={LOADING_REPLAY} />
          </Match>
          <Match when={selected() === null}>
            <Hero
              disabled={firstId() === null}
              count={windows()?.length ?? null}
              onStart={() => {
                const id = firstId();
                if (id !== null) open(id);
              }}
            />
          </Match>
          <Match when={readyWin()}>
            <Player
              win={readyWin() as Win}
              sourceLabel={runs()?.sourceLabel ?? ""}
              focusHeading={focusHeading()}
              onBack={() => open(null)}
            />
          </Match>
        </Switch>
      </div>
    </div>
  );
}
