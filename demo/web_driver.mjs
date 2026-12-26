// Runs the web scenes of the demo in Chromium with Playwright, and records one video per scene.
// Called by demo/drive_web.py with one argument: the path of a plan JSON file. The plan holds the port,
// the token file, the output folder and, per step, the action and the minimum seconds of its window.
// Playwright comes from the repo's own console/web/node_modules (no second install).
// The token is read here from the throwaway HOME and typed into the password field. It is never logged,
// and the page text is checked for it after each scene.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const plan = JSON.parse(readFileSync(process.argv[2], "utf8"));
const webDir = plan.webDir;
const require = createRequire(join(webDir, "package.json"));
const { chromium, expect } = require("@playwright/test");

const token = readFileSync(plan.tokenFile, "utf8").trim();
const baseURL = `http://127.0.0.1:${plan.port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fills {session:N} with the N-th session id of the server (newest first, the order of the API). The ids are
// read through the API with the token header. They are used only where a scene needs them (the Compare dialog).
async function resolve(page, text) {
  if (!text.includes("{session:")) return text;
  const response = await page.request.get(`${baseURL}/api/inv/sessions`, { headers: { "X-Cerberus-Token": token } });
  const ids = [...new Set((await response.text()).match(/[0-9a-f]{32}/g) ?? [])];
  return text.replace(/\{session:(\d+)\}/g, (_, n) => {
    const id = ids[Number(n) - 1];
    if (!id) throw new Error(`no session ${n} on the server`);
    return id;
  });
}

async function runAction(page, action) {
  switch (action.type) {
    case "none":
      return;
    case "type": {
      if (action.focus) await page.getByLabel(action.focus, { exact: true }).focus();
      await page.keyboard.type(await resolve(page, action.text), { delay: 60 });
      return;
    }
    case "open":
      await page.goto(`${baseURL}${action.path}`);
      return;
    case "connect":
      await connect(page);
      return;
    case "press":
      await page.keyboard.press(action.key);
      for (const key of action.then ?? []) await page.keyboard.press(key);
      return;
    case "click":
      await page.getByRole(action.role, { name: action.name, exact: true }).click();
      return;
    case "wait_text":
      await page.getByText(action.text).first().waitFor({ state: "visible", timeout: 30000 });
      return;
    default:
      throw new Error(`unknown web action type: ${action.type}`);
  }
}

async function connect(page) {
  await page.goto(`${baseURL}/#/investigator`);
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible({ timeout: 30000 });
  const input = page.getByLabel("Access token");
  await input.fill(token);
  await input.press("Enter");
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused({ timeout: 30000 });
}

mkdirSync(plan.outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: plan.chromePath });
const results = [];
try {
  for (const scene of plan.scenes) {
    const videoDir = join(plan.outDir, `video-${scene.id}`);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const pageStart = performance.now();
    if (scene.preconnect) await connect(page); // off camera: the clip starts when the first step starts
    const t0 = performance.now();
    const steps = [];
    for (const step of scene.steps) {
      const start = (performance.now() - t0) / 1000;
      try {
        await runAction(page, step.action);
      } catch (error) {
        // A screenshot of the failing step helps to find the cause. It holds no token (the password field is masked).
        await page.screenshot({ path: join(plan.outDir, `fail-${scene.id}-${steps.length}.png`) });
        throw error;
      }
      const elapsed = (performance.now() - t0) / 1000 - start;
      const remaining = step.minSeconds - elapsed;
      if (remaining > 0) await sleep(remaining * 1000);
      steps.push({ start, end: (performance.now() - t0) / 1000 });
    }
    const pageText = await page.innerText("body");
    writeFileSync(join(plan.outDir, `pagetext-${scene.id}.txt`), pageText, "utf8");
    if (pageText.includes(token)) {
      throw new Error(`scene ${scene.id}: the token appears in the page text. Stop.`);
    }
    const video = page.video();
    await page.close();
    await context.close();
    const videoPath = await video.path();
    results.push({
      id: scene.id,
      clipOffset: (t0 - pageStart) / 1000,
      steps,
      video: videoPath,
    });
    console.log(`web scene ${scene.id}: ${steps.length} steps, ${steps.at(-1).end.toFixed(1)} s`);
  }
} finally {
  await browser.close();
}
writeFileSync(join(plan.outDir, "web-timeline.json"), JSON.stringify(results, null, 2) + "\n", "utf8");
