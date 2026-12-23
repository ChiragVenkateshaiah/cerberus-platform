import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import { ttAllow } from "./tt-allow-plugin.ts";
import { CERBERUS_RELEASE_LINE } from "./src/version";

// ADR 0040 D6, D7. The server serves dist with a CSP that forbids inline script and inline style.
// The build must emit only files: no inline <script> and no inline style attribute.
// ADR 0040 D6. The plugin writes dist/tt-allow.js, the default Trusted Types policy.
// CONSOLE_WEB_PROBE=1 adds the Playwright proof page (e2e/probe.html). It is off by default.
const probe = process.env.CONSOLE_WEB_PROBE === "1";
export default defineConfig({
  plugins: [solid(), tailwindcss(), ttAllow()],
  define: {
    // The footer release line (21.21 S2), fixed at build time. No runtime fetch and no API.
    __CERBERUS_VERSION__: JSON.stringify(CERBERUS_RELEASE_LINE),
  },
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
