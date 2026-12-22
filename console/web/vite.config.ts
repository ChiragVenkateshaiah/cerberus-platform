import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import { ttAllow } from "./tt-allow-plugin.ts";

// ADR 0040 D6, D7. The server serves dist with a CSP that forbids inline script and inline style.
// The build must emit only files: no inline <script> and no inline style attribute.
// ADR 0040 D6. The plugin writes dist/tt-allow.js, the default Trusted Types policy.
// CONSOLE_WEB_PROBE=1 adds the Playwright proof page (e2e/probe.html). It is off by default.
const probe = process.env.CONSOLE_WEB_PROBE === "1";
export default defineConfig({
  plugins: [solid(), tailwindcss(), ttAllow()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: probe
      ? {
          input: {
            main: fileURLToPath(new URL("./index.html", import.meta.url)),
            probe: fileURLToPath(new URL("./e2e/probe.html", import.meta.url)),
          },
        }
      : undefined,
  },
});
