import { join } from "node:path";
import { tmpdir } from "node:os";
import { defineConfig } from "@playwright/test";

// LOCAL ONLY, not in CI or verify (ADR 0040 D6). Builds the probe pages into dist, then serves
// dist with the real server (cerberus_app.server, the real CSP). Spare port, not 8765 or 8791.
const PORT = Number(process.env.WEB_E2E_PORT ?? 8792);
// The server writes its token under HOME. A throwaway HOME keeps the real ~/.cerberus untouched.
const E2E_HOME = join(tmpdir(), "cerberus-web-e2e-home");

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `CONSOLE_WEB_PROBE=1 bun run build && ../../.venv-app/bin/python e2e/serve.py ${PORT} --investigator`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { HOME: E2E_HOME },
  },
  projects: [{ name: "chromium", use: { viewport: { width: 1280, height: 800 } } }],
});
