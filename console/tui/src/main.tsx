// The terminal client entry point. It reads the settings first. A config error prints one fixed
// line to stderr and exits 1: the text never names a path, a token or a server reply.
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createSignal } from "solid-js";
import { ConfigError, createConsoleStore, createTabSet, VERSION_LINE, type Api } from "console-client-core";
import { App } from "./app";
import { readScope } from "./status";
import { writeExport } from "./export-file";
import { loadApi, readCliSettings, TOKEN_MISSING_TEXT } from "./config";
import { applyTheme } from "./colors";
import { crashListenerSnapshot, installCrashHandlers, installSignalHandlers, makeCrashHandler, removeListenersSince } from "./crash";
import { createConsoleSession, REQUEST_FAILED } from "./session";
import { folderNotice, parseTuiArgs, USAGE_LINE } from "./args";
import { homedir } from "node:os";
import { discoverService, type Discovery } from "./service";

const CONFIG_LINE = "The terminal client cannot start. Check the server address and the token file.\n";

async function main(): Promise<void> {
  // The options are --last, [directory] and --server <URL> (ADR 0050 Amendment 2 D13). A bad argument prints one fixed line.
  const args = process.argv.slice(2);
  // --version and -V print one line and exit 0. This runs before the settings, the token and the raw mode (21.21 S2).
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-V")) {
    process.stdout.write(`${VERSION_LINE}\n`);
    process.exit(0);
  }
  // The arguments and the server URL are checked before the token is read. A bad one stops here.
  const parsed = parseTuiArgs(args);
  if (parsed.kind === "refused") {
    process.stderr.write(`${parsed.text}\n`);
    process.exit(1);
  }
  // Help goes to stderr: main.tsx may write to stdout only for --version (source-scan, card 21.21 S2).
  if (parsed.kind === "help") {
    process.stderr.write(`${USAGE_LINE}\n`);
    process.exit(0);
  }
  const resumeLast = parsed.last;
  // The theme comes from the settings file before the first render. A bad file gives the dark default.
  // The keys come from the same file (card 21.20i). A bad key gives its default, so the screen always has a keymap.
  // The client settings come from cli.json or cli.jsonc (card 21.23c). A notice, if any, shows on the start screen.
  const loaded = readCliSettings();
  const settings = loaded.config;
  applyTheme(settings.theme);
  // A running shared service is used only when no server address and no token file is given (card 21.23f).
  // Discovery sends no token and ends before the token file is read.
  let found: Discovery = {};
  if (parsed.server === undefined && !process.env.CERBERUS_INV_URL && !process.env.CERBERUS_INV_TOKEN_FILE) {
    found = await discoverService({ home: homedir(), fetch });
  }
  const server = parsed.server ?? found.url;
  // The folder argument is checked but not sent: with a server to attach to, one notice says so (ADR 0050 Amendment 2 D13).
  const notices = [loaded.notice, folderNotice({ directory: parsed.directory, server }), found.notice].filter(
    (text): text is string => text !== undefined,
  );
  let api: Api;
  try {
    api = loadApi(process.env, undefined, server);
  } catch (error) {
    const missing = error instanceof ConfigError && error.message === TOKEN_MISSING_TEXT;
    process.stderr.write(missing ? `${TOKEN_MISSING_TEXT}\n` : CONFIG_LINE);
    process.exit(1);
  }
  // Each tab has its own store and session (card 21.20k). The first tab is shown at start.
  const tabs = createTabSet({
    makeTab: () => {
      const store = createConsoleStore();
      return { store, session: createConsoleSession({ api, store }) };
    },
  });
  // The server scope for the status line (ADR 0051 D1), retried a few times. A last failure shows nothing and stops nothing.
  const [serverScope, setServerScope] = createSignal<string | undefined>();
  void readScope(api).then(setServerScope);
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
          serverScope={serverScope()}
          writeExport={writeExport}
          keys={settings.keys}
          leader={settings.leader}
          startSidebar={settings.startSidebar}
          startToolBlocks={settings.startToolBlocks}
          startTheme={settings.theme}
          settingsNotice={notices.length > 0 ? notices.join(" | ") : undefined}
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
