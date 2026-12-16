import { join } from "node:path";
import { tmpdir } from "node:os";
import { defineConfig } from "@playwright/test";

// Runs locally (make web-e2e) and in CI (job web-e2e, console-bun.yml; not a required check), not in
// verify (ADR 0040 D6, D7). Builds the probe pages into dist, then serves
// dist with the real server (cerberus_app.server, the real CSP). Spare port, not 8765 or 8791.
const PORT = Number(process.env.WEB_E2E_PORT ?? 8792);
// The server writes its token under HOME. A throwaway HOME keeps the real ~/.cerberus untouched.
const E2E_HOME = join(tmpdir(), "cerberus-web-e2e-home");
const CLEAR_SESSIONS = E2E_HOME.endsWith("cerberus-web-e2e-home")
  ? `rm -rf "${E2E_HOME}/.cerberus/sessions"`
  : "exit 1";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    // The sessions folder of the throwaway HOME is cleared first: the server refuses a new session after 100 (MAX_SESSIONS).
    // The path is explicit and guarded, never "$HOME": a missing HOME override must not reach the real home.
    command: `${CLEAR_SESSIONS} && CONSOLE_WEB_PROBE=1 bun run build && ../../.venv-app/bin/python e2e/serve.py ${PORT} --investigator`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { HOME: E2E_HOME },
  },
  projects: [{ name: "chromium", use: { viewport: { width: 1280, height: 800 } } }],
});
