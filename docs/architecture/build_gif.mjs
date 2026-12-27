// Builds docs/architecture/console-architecture.gif from console-architecture.html.
//
// How it works: the page has a "frame mode". The address console-architecture.html#frame=N (N = 1 to 12)
// draws one step of the diagram on a fixed 960 x 540 stage, in light colours, with no motion. This script
// opens each frame in a headless Chromium (Playwright from console/web, the same way demo/web_driver.mjs
// does), takes a PNG, and joins the PNGs into a GIF with ffmpeg (palettegen and paletteuse).
//
// Offline: the page is opened as a file:// address and every other request is blocked and counted. The run
// fails if the page makes any request other than the file itself. The PNG frames live in a temporary folder
// that is deleted at the end. Only the GIF is written to the repo.
//
// Usage (from the repo root):
//   export PATH="$HOME/.bun/bin:$PATH"; (cd console && bun install --frozen-lockfile --ignore-scripts)
//   bun docs/architecture/build_gif.mjs
// It needs ffmpeg on PATH and a Chromium in ~/.cache/ms-playwright (the repo's own Playwright cache).
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const page = join(here, "console-architecture.html");
const out = join(here, "console-architecture.gif");
const FRAMES = 12;
// Seconds each frame stays on screen. The map and the last frame stay longer.
const SECONDS = [3, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 4.5];
const MAX_BYTES = 2.5 * 1024 * 1024;

function findChromium() {
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(cache)) throw new Error("no ~/.cache/ms-playwright: run the repo's playwright install first");
  const names = readdirSync(cache).sort().reverse();
  for (const [prefix, tail] of [
    ["chromium_headless_shell-", "chrome-headless-shell-linux64/chrome-headless-shell"],
    ["chromium-", "chrome-linux64/chrome"],
  ]) {
    for (const name of names.filter((n) => n.startsWith(prefix))) {
      const path = join(cache, name, tail);
      if (existsSync(path)) return path;
    }
  }
  throw new Error("no Chromium found in ~/.cache/ms-playwright");
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${String(r.stderr).slice(-400)}`);
}

const require = createRequire(join(root, "console", "web", "package.json"));
const { chromium } = require("@playwright/test");

const work = mkdtempSync(join(tmpdir(), "cerberus-gif-"));
try {
  const browser = await chromium.launch({ executablePath: findChromium() });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "reduce" });
  const tab = await context.newPage();
  const foreign = [];
  const problems = [];
  await tab.route("**/*", (route) => {
    if (route.request().url().startsWith("file://")) return route.continue();
    foreign.push(route.request().url().slice(0, 80));
    return route.abort();
  });
  tab.on("console", (m) => { if (m.type() === "error") problems.push(m.text().slice(0, 120)); });
  tab.on("pageerror", (e) => problems.push(String(e).slice(0, 120)));
  const base = pathToFileURL(page).href;
  const list = [];
  for (let n = 1; n <= FRAMES; n += 1) {
    await tab.goto(`${base}#frame=${n}`);
    await tab.reload(); // a changed hash alone does not rerun the page script
    const file = join(work, `f${String(n).padStart(2, "0")}.png`);
    await tab.screenshot({ path: file });
    list.push(`file '${file}'`, `duration ${SECONDS[n - 1]}`);
  }
  list.push(list[list.length - 2]); // the concat demuxer needs the last file again
  await browser.close();
  if (foreign.length || problems.length) throw new Error(`requests: ${JSON.stringify(foreign)}, errors: ${JSON.stringify(problems)}`);

  const listing = join(work, "frames.txt");
  writeFileSync(listing, list.join("\n") + "\n");
  const palette = join(work, "palette.png");
  run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing,
    "-vf", "palettegen=max_colors=64:stats_mode=diff", palette]);
  run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-i", palette,
    "-lavfi", "paletteuse=dither=none", "-loop", "0", out]);
  const size = statSync(out).size;
  console.log(`wrote ${out}: ${FRAMES} frames, ${size} bytes`);
  if (size > MAX_BYTES) throw new Error("the GIF is over 2.5 MB");
} finally {
  rmSync(work, { recursive: true, force: true });
}
