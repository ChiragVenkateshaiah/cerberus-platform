// The terminal client entry point. It reads the settings first. A config error prints one fixed
// line to stderr and exits 1: the text never names a path, a token or a server reply.
import { createCliRenderer, type CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createConsoleStore, type Api } from "console-client-core";
import { App } from "./app";
import { loadApi } from "./config";
import { crashListenerSnapshot, installCrashHandlers, makeCrashHandler, removeListenersSince } from "./crash";
import { createConsoleSession, REQUEST_FAILED } from "./session";

const CONFIG_LINE = "The terminal client cannot start. Check the server address and the token file.\n";

async function main(): Promise<void> {
  let api: Api;
  try {
    api = loadApi();
  } catch {
    process.stderr.write(CONFIG_LINE);
    process.exit(1);
  }
  const store = createConsoleStore();
  const session = createConsoleSession({ api, store });
  // The model list fills the eval_status shown in the footer. A failure shows one fixed error line.
  api.listModels().then(
    (list) => store.dispatch({ type: "models/loaded", models: list.models }),
    () => store.dispatch({ type: "api/error", code: "models", text: REQUEST_FAILED }),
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
  try {
    await render(
      () => <App session={session} store={store} api={api} onQuit={() => renderer.destroy()} />,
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
