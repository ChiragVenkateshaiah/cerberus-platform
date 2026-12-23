import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Runs locally (make web-e2e) and in CI (job web-e2e, console-bun.yml; not a required check), not in
// verify (ADR 0040 D6, D7). Builds the probe pages into dist, then serves
// dist with the real server (cerberus_app.server, the real CSP).
// Each run takes a free port and its own throwaway HOME, so two runs at once do not clash. The parent
// process sets both in the environment before the workers start; the workers load this file again and
// read the same values. WEB_E2E_PORT, when set, is used as it is.
if (!process.env.WEB_E2E_PORT) {
  process.env.WEB_E2E_PORT = execFileSync(
    process.execPath,
    [
      "-e",
      "const s = require('node:net').createServer(); s.listen(0, '127.0.0.1', () => { process.stdout.write(String(s.address().port)); s.close(); });",
    ],
    { encoding: "utf8" },
  ).trim();
}
if (!process.env.WEB_E2E_HOME) {
  process.env.WEB_E2E_HOME = mkdtempSync(join(tmpdir(), "cerberus-web-e2e-home-"));
  // Only the parent removes the folder. The workers see WEB_E2E_HOME already set, so they do not register this.
  process.on("exit", () => rmSync(process.env.WEB_E2E_HOME ?? "", { recursive: true, force: true }));
}
const PORT = Number(process.env.WEB_E2E_PORT);
// The server writes its token under HOME. A throwaway HOME keeps the real ~/.cerberus untouched.
const E2E_HOME = process.env.WEB_E2E_HOME ?? "";
const CLEAR_SESSIONS = E2E_HOME.includes("cerberus-web-e2e-home")
  ? `rm -rf "${E2E_HOME}/.cerberus/sessions"`
  : "exit 1";
// The decision log of the throwaway HOME is cleared too: a mark from an earlier run would change the list (ADR 0045).
const CLEAR_DECISIONS = E2E_HOME.includes("cerberus-web-e2e-home")
  ? `rm -rf "${E2E_HOME}/.cerberus/decisions"`
  : "exit 1";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // One retry in CI only. The model-select and findings keyboard cases raced on slow runners (five variants in 2026-12);
  // a case that fails twice still fails the run, and the list reporter shows a retried case as flaky. Locally there is no retry.
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    // The sessions folder of the throwaway HOME is cleared first: the server refuses a new session after 100 (MAX_SESSIONS).
    // The path is explicit and guarded, never "$HOME": a missing HOME override must not reach the real home.
    command: `${CLEAR_SESSIONS} && ${CLEAR_DECISIONS} && CONSOLE_WEB_PROBE=1 bun run build && ../../.venv-app/bin/python e2e/serve.py ${PORT} --investigator --decisions`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { HOME: E2E_HOME },
  },
  projects: [{ name: "chromium", use: { viewport: { width: 1280, height: 800 } } }],
});
