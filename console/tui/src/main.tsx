// The terminal client entry point. It reads the settings first. A config error prints one fixed
// line to stderr and exits 1: the text never names a path, a token or a server reply.
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createConsoleStore, createTabSet, VERSION_LINE, type Api } from "console-client-core";
import { App } from "./app";
import { writeExport } from "./export-file";
import { loadApi, readCliSettings } from "./config";
import { applyTheme } from "./colors";
import { crashListenerSnapshot, installCrashHandlers, installSignalHandlers, makeCrashHandler, removeListenersSince } from "./crash";
import { createConsoleSession, REQUEST_FAILED } from "./session";

const CONFIG_LINE = "The terminal client cannot start. Check the server address and the token file.\n";
const ARGS_LINE = "The only option is --last.\n";

async function main(): Promise<void> {
  // The only option is --last. Any other argument prints one fixed line; the argument is not echoed.
  const args = process.argv.slice(2);
  // --version and -V print one line and exit 0. This runs before the settings, the token and the raw mode (21.21 S2).
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-V")) {
    process.stdout.write(`${VERSION_LINE}\n`);
    process.exit(0);
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== "--last")) {
    process.stderr.write(ARGS_LINE);
    process.exit(1);
  }
  const resumeLast = args[0] === "--last";
  // The theme comes from the settings file before the first render. A bad file gives the dark default.
  // The keys come from the same file (card 21.20i). A bad key gives its default, so the screen always has a keymap.
  // The client settings come from cli.json or cli.jsonc (card 21.23c). A notice, if any, shows on the start screen.
  const loaded = readCliSettings();
  const settings = loaded.config;
  applyTheme(settings.theme);
  let api: Api;
  try {
    api = loadApi();
  } catch {
    process.stderr.write(CONFIG_LINE);
    process.exit(1);
  }
  // Each tab has its own store and session (card 21.20k). The first tab is shown at start.
  const tabs = createTabSet({
    makeTab: () => {
      const store = createConsoleStore();
      return { store, session: createConsoleSession({ api, store }) };
    },
  });
  // The model list fills the eval_status shown in the footer. A failure shows one fixed error line.
  // A tab opened later copies the list of the first tab, so every tab shown now gets it.
  api.listModels().then(
    (list) => tabs.tabs().forEach((tab) => tab.store.dispatch({ type: "models/loaded", models: list.models })),
    () => tabs.tabs().forEach((tab) => tab.store.dispatch({ type: "api/error", code: "models", text: REQUEST_FAILED })),
  );
  // OpenTUI adds its own crash listeners inside createCliRenderer. Those listeners only log the
  // error, so they are removed and replaced by makeCrashHandler (crash.ts).
  const before = crashListenerSnapshot(process);
  let renderer: CliRenderer;
  const crash = makeCrashHandler({
    destroy: () => renderer.destroy(),
    stderr: process.stderr,
    exit: (code) => process.exit(code),
  });
  try {
    renderer = await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: false,
      consoleMode: "disabled",
      openConsoleOnError: false,
    });
  } catch {
    crash();
    return;
  }
  removeListenersSince(process, before);
  installCrashHandlers(process, crash);
  // A signal restores the terminal at once and exits with its own code (crash.ts SIGNAL_EXIT_CODES).
  installSignalHandlers(process, { destroy: () => renderer.destroy(), exit: (code) => process.exit(code) });
  try {
    await render(
      () => (
        <App
          tabs={tabs}
          session={tabs.active().session}
          store={tabs.active().store}
          api={api}
          onQuit={() => renderer.destroy()}
          resumeLast={resumeLast}
          sidebarList
          writeExport={writeExport}
          keys={settings.keys}
          leader={settings.leader}
          settingsNotice={loaded.notice}
        />
      ),
      renderer,
    );
  } catch {
    crash();
    return;
  }
  await renderer.closed;
  process.exit(0);
}

void main();
