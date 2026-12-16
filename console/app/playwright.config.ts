import { defineConfig } from "@playwright/test";

// The tests run against the BUILT app served by the real local server (`make app-react`),
// so the real CSP, nonce and headers apply. Build first: `npm run build`.
// Spare port, not the default 8765.
const PORT = Number(process.env.E2E_PORT ?? 8791);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `make -C ../.. app-react PORT=${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: "desktop-1280", use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone-390", use: { viewport: { width: 390, height: 844 } } },
  ],
});
