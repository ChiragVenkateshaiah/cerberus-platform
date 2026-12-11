import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, expectAxeClean, test } from "./fixtures";

// The hostile corpus (console/tests/hostile.py, via src/test/hostile.json) in every text slot of
// a window, served through the real page. It must show as text: no script runs, no node appears.
const hostile = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../src/test/hostile.json"), "utf8"),
) as string[];
const picks = hostile.filter((s) => s.trim() !== "" && s.length < 200 && !s.includes("\x00"));

const MARKUP = [
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "[x](javascript:alert(1))",
  "' OR 1=1--",
];

function windowWith(bad: string) {
  return {
    id: "w01",
    from: "2026-11-26T12:00Z",
    to: bad,
    truth: [{ issuer: bad, type: bad, grade: bad }],
    status: "answered",
    stop_reason: null,
    steps: [
      {
        n: 1,
        tool: bad,
        args_summary: bad,
        result_summary: {
          row_count: 1,
          rows: [{ issuer: bad, reject_rate: 0.064, volume: 1200, [bad]: bad }],
        },
      },
    ],
    answer: {
      finding: true,
      issuer: bad,
      type: bad,
      start: bad,
      note: bad,
      numbers: [{ label: bad, value: 0.064, cite: "t1:rows.0.reject_rate" }],
    },
    synthetic: true,
    fictional: true,
  };
}

test("hostile strings in every text slot show as text only", async ({ page }, info) => {
  const phone = info.project.name === "phone-390";
  const win = windowWith(picks.join(" ~ "));
  const summary = { id: "w01", from: win.from, to: win.to, truth: win.truth, status: win.status };
  await page.route("**/api/runs", (route) =>
    route.fulfill({
      json: {
        ok: true,
        labels: { run: "recorded run of synthetic data", replay: "synthetic", persona: "(fictional)" },
        runs: [],
        replay: { source_label: "frozen synthetic sample", windows: [summary] },
      },
    }),
  );
  await page.route("**/api/replay/w01", (route) => route.fulfill({ json: { ok: true, window: win } }));
  await page.goto("/");
  if (phone) await page.getByRole("tab", { name: "Windows" }).click();
  await page.getByRole("button", { name: /^w01/ }).click();
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByRole("button", { name: "Show evidence t1 for number 1" }).click();
  for (const m of MARKUP) {
    await expect(page.getByTestId("thread")).toContainText(m, { useInnerText: false });
  }
  const injected = await page.evaluate(
    () => document.querySelectorAll("#root script, #root img, #root iframe, #root a, #root svg").length,
  );
  expect(injected).toBe(0);
  const handlers = await page.evaluate(
    () => document.querySelectorAll("#root [onerror], #root [onclick], #root [onload], #root [href], #root [src]").length,
  );
  expect(handlers).toBe(0);
  await expectAxeClean(page);
});
