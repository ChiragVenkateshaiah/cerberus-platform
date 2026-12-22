import { readFileSync } from "node:fs";
import path from "node:path";

import type { Page } from "@playwright/test";

import { connect } from "./helpers";
import { expect, expectAxeClean, test } from "./fixtures";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The shell, the Security checks screen
// and the states of that screen, against the real server. The snapshot is the committed one, as the server loads
// it. A hostile body is served through page.route, so the check shows only the fixed text.

// The committed snapshot, as the server loads it, so the checks do not hard-code its values.
const snap = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../../observability/showcase/security.json"), "utf8"),
) as { generated_at: string; commit_sha: string; tools: { name: string; ran: boolean }[]; findings: unknown[] };

// The server cannot load another snapshot file (no environment variable or option for it), so a
// variant is served through the page route. It is a body of the shape the server sends, with detail an
// open finding must never show.
const ID = "a".repeat(8) + "1".repeat(56);
const variant = (extra: Record<string, unknown> = {}) => {
  const doc = JSON.parse(JSON.stringify(snap)) as Record<string, unknown>;
  const finding = {
    id: ID,
    tool: "pip-audit",
    rule_id: "GHSA-test",
    severity: "unknown",
    state: "open",
    advisory_id: "GHSA-cccc-ffff-gggg",
    package: "leaky-package",
    location: { path: "console/secret_file.py", line: 77 },
    fixed_in_pr: null,
    accepted_reason: null,
  };
  return {
    ...doc,
    findings: [finding],
    counts: {
      total: 1, open: 1, fixed: 0, accepted: 0, open_critical: 0, open_high: 0,
      open_medium: 0, open_low: 0, open_unknown: 1, dropped: 0,
    },
    summary: [
      { text_key: "tool_reported", tool: "pip-audit", finding_ids: [ID] },
      { text_key: "open_findings", tool: null, finding_ids: [ID] },
    ],
    ...extra,
  };
};
async function serve(page: Page, security: unknown) {
  await page.route("**/api/security", (route) => route.fulfill({ json: { ok: true, security } }));
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Console sections" });
const BANNED = /\b(secure|production|agents?|clean|safe|passed)\b/i;

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

test("journey: the first screen is Replay, then the Security checks screen from the nav", async ({ page }) => {
  await page.goto("/");
  await expect(nav(page).getByRole("button", { name: "Replay" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "Watch an incident investigation, step by step" })).toBeVisible();
  await nav(page).getByRole("button", { name: "Security" }).click();
  await expect(page).toHaveURL(/#\/security$/);
  await expect(page.getByRole("heading", { level: 2, name: "Security checks" })).toBeVisible();
  await expect(nav(page).getByRole("button", { name: "Security" })).toHaveAttribute("aria-current", "page");

  const snapshot = page.getByTestId("snapshot");
  await expect(snapshot).toContainText(snap.generated_at.slice(0, 10));
  await expect(snapshot).toContainText(snap.commit_sha.slice(0, 7));
  await expect(snapshot).not.toContainText(snap.commit_sha);
  await expect(snapshot).toContainText("These checks ran on that commit and date. They are checks, not a guarantee.");

  await expect(page.getByTestId("headline-count")).toHaveText("0");
  await expect(page.getByTestId("headline")).toContainText("open at high, critical or unknown severity");
  const rows = page.getByTestId("tools").getByRole("row");
  await expect(rows).toHaveCount(snap.tools.length + 1);
  await expect(page.getByTestId("tools").getByText("not run")).toHaveCount(snap.tools.filter((t) => !t.ran).length);
  await expect(page.getByRole("heading", { name: "Findings" })).toBeVisible();
  await expect(page.getByText("No findings are recorded in this snapshot.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Summary written by a script from the rows below (no model)" }),
  ).toBeVisible();
  await expect(page.getByTestId("summary").getByRole("listitem")).toHaveCount(7);
  const text = (await page.getByRole("main").innerText()) + (await page.title());
  expect(text).not.toMatch(BANNED);
  await expectAxeClean(page);

  await nav(page).getByRole("button", { name: "Replay" }).click();
  await expect(page).toHaveURL(/#\/replay$/);
});

test("the screen opens from the hash, and an unknown hash shows Replay", async ({ page }) => {
  await page.goto("/#/security");
  await expect(page.getByRole("heading", { level: 2, name: "Security checks" })).toBeVisible();
  await page.goto("/#/nothing-here");
  await expect(page.getByRole("heading", { level: 2, name: "Watch an incident investigation, step by step" })).toBeVisible();
});

test("the Investigator stays connected: it is hidden on other screens and shown again", async ({ page }) => {
  await connect(page);
  await nav(page).getByRole("button", { name: "Security" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Security checks" })).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toBeHidden();
  await nav(page).getByRole("button", { name: "Investigator" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect" })).toBeHidden();
  await expectAxeClean(page);
});

test("the chat fits under the header at 390 wide, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  const box = await page.getByLabel("Message", { exact: true }).boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);
  await noSidewaysScroll(page);
});

test("the chat fits under the header at 1280 by 800, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await connect(page);
  const box = await page.getByLabel("Message", { exact: true }).boundingBox();
  expect(box).not.toBeNull();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(800);
  await noSidewaysScroll(page);
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} colour scheme`, () => {
    test.use({ colorScheme: scheme });

    test(`${scheme}: axe is clean on the committed snapshot and on an open unknown finding`, async ({ page }) => {
      await page.goto("/#/security");
      await expect(page.getByTestId("headline-count")).toHaveText("0");
      await expectAxeClean(page);
      await noSidewaysScroll(page);

      await serve(page, variant());
      await page.goto("/#/security");
      await page.reload(); // a fresh load, so the routed body is the one shown
      await expect(page.getByTestId("headline-count")).toHaveText("1");
      await expect(page.getByTestId("findings")).toBeVisible();
      await expectAxeClean(page);
      await noSidewaysScroll(page);
    });
  });
}

test("an open finding at unknown severity counts as high and shows no detail", async ({ page }) => {
  await serve(page, variant());
  await page.goto("/#/security");
  await expect(page.getByTestId("headline-count")).toHaveText("1");
  await expect(page.getByTestId("n-open-unknown")).toHaveText("1");
  const li = page.getByTestId("findings").getByRole("listitem");
  await expect(li).toHaveCount(1);
  await expect(li).toContainText("Unknown (counted as high)");
  await expect(li).toContainText("GHSA-test");
  const main = page.getByRole("main");
  for (const leak of ["leaky-package", "GHSA-cccc-ffff-gggg", "secret_file", "console/secret"]) {
    await expect(main).not.toContainText(leak);
  }
  expect(await page.content()).not.toContain("secret_file"); // not in the DOM at all, not even hidden
});

test("a fixed finding shows its detail as text, with no link", async ({ page }) => {
  const doc = variant();
  const f = (doc.findings as Record<string, unknown>[])[0];
  Object.assign(f, { state: "fixed", fixed_in_pr: 321, severity: "medium" });
  Object.assign(doc, {
    counts: { total: 1, open: 0, fixed: 1, accepted: 0, open_critical: 0, open_high: 0, open_medium: 0, open_low: 0, open_unknown: 0, dropped: 0 },
    summary: [{ text_key: "fixed_findings", tool: null, finding_ids: [ID] }],
  });
  await serve(page, doc);
  await page.goto("/#/security");
  const li = page.getByTestId("findings").getByRole("listitem");
  await expect(li).toContainText("leaky-package");
  await expect(li).toContainText("console/secret_file.py:77");
  await expect(li).toContainText("#321");
  expect(await page.locator("#root a, #root [href]").count()).toBe(0);
  await expect(page.getByTestId("headline-count")).toHaveText("0");
});

test("keyboard only: nav to the screen, then the tools table region", async ({ page }) => {
  await page.goto("/#/replay");
  const secNav = nav(page).getByRole("button", { name: "Security" });
  for (let i = 0; i < 12 && !(await secNav.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(secNav).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/security$/);
  await expect(page.getByTestId("tools")).toBeVisible();
  const region = page.getByRole("region", { name: "Tools that were asked to run" });
  for (let i = 0; i < 12 && !(await region.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(region).toBeFocused();
  const ring = await region.evaluate((el) => {
    const s = getComputedStyle(el);
    return s.boxShadow !== "none" || s.outlineStyle !== "none";
  });
  expect(ring).toBe(true);
  await expectAxeClean(page);
});

test("the screen reloads its snapshot each time it opens", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/security")) requests.push(r.url());
  });
  await page.goto("/#/security");
  await expect(page.getByTestId("tools")).toBeVisible();
  await page.goto("/#/replay");
  await expect(page.getByRole("heading", { level: 2, name: "Watch an incident investigation, step by step" })).toBeVisible();
  await page.goto("/#/security");
  await expect(page.getByTestId("tools")).toBeVisible();
  expect(requests.length).toBe(2);
});

test("a slow load shows the loading state, then the snapshot", async ({ page }) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/security", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/#/security");
  await expect(page.getByRole("status")).toContainText("Loading the security checks.");
  release();
  await expect(page.getByTestId("headline-count")).toHaveText("0");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("no animation or transition on the screen; the CSP stays clean", async ({ page }) => {
    await page.goto("/#/security");
    await expect(page.getByTestId("tools")).toBeVisible();
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll("*")) {
        const s = getComputedStyle(el);
        if (s.animationName !== "none") out.push(`${el.tagName} animation ${s.animationName}`);
        if (parseFloat(s.transitionDuration) > 0) out.push(`${el.tagName} transition ${s.transitionDuration}`);
      }
      return out;
    });
    expect(bad).toEqual([]);
    await expectAxeClean(page);
  });
});

test("the page has no script, image, frame or link from the data; no sideways scroll", async ({ page }) => {
  await page.goto("/#/security");
  await expect(page.getByTestId("tools")).toBeVisible();
  const n = await page.evaluate(
    () => document.querySelectorAll("#root script, #root img, #root iframe, #root a, #root [href], #root [src]").length,
  );
  expect(n).toBe(0);
  await noSidewaysScroll(page);
});

test("hostile text in every slot of a snapshot shows no markup and no hostile string", async ({ page }) => {
  const bad = "<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) ‮evil \u001b[31mred";
  await serve(page, {
    schema_version: 1,
    generated_at: bad,
    commit_sha: bad,
    tools: [{ name: bad, version: bad, ran: true, exit_code: 0 }],
    findings: [
      {
        id: bad, tool: bad, rule_id: bad, severity: bad, state: bad, advisory_id: bad, package: bad,
        location: { path: bad, line: bad }, fixed_in_pr: bad, accepted_reason: bad,
      },
    ],
    counts: { total: 1, open: 1, fixed: 0, accepted: 0, open_critical: 0, open_high: 0, open_medium: 0, open_low: 0, open_unknown: 1, dropped: 0 },
    summary: [{ text_key: bad, tool: bad, finding_ids: [bad] }],
  });
  await page.goto("/#/security");
  await expect(page.getByTestId("findings")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).not.toContainText("alert(1)");
  await expect(main).not.toContainText("evil");
  expect(await page.evaluate(() => document.querySelectorAll("#root script, #root img, #root iframe, #root a, #root [onerror], #root [href], #root [src]").length)).toBe(0);
  await expectAxeClean(page);
  await noSidewaysScroll(page);
});

test("a finding with an unknown tool, severity and state shows the fixed fallback text, not the server text", async ({ page }) => {
  const doc = variant();
  const finding = { ...(doc.findings as Record<string, unknown>[])[0], tool: "not-a-tool", severity: "weird", state: "weird" };
  await serve(page, { ...doc, findings: [finding] });
  await page.goto("/#/security");
  const findings = page.getByTestId("findings");
  await expect(findings).toContainText("A tool the app does not know");
  await expect(findings).toContainText("A severity the app does not know");
  await expect(findings).toContainText("A state the app does not know");
  await expect(findings).not.toContainText("weird");
  await expect(findings).not.toContainText("not-a-tool");
});

test("a snapshot with no tools and no summary shows the screen with empty tables and no crash", async ({ page }) => {
  await serve(page, { ...snap, tools: [], summary: [] });
  await page.goto("/#/security");
  await expect(page.getByTestId("headline-count")).toHaveText("0");
  await expect(page.getByTestId("tools").getByRole("row")).toHaveCount(1);
  await expect(page.getByTestId("summary").getByRole("listitem")).toHaveCount(0);
  await expectAxeClean(page);
});

test("a failed /api/security shows the fixed message, and Try again loads the snapshot", async ({ page, guard }) => {
  guard.allowCsp = true; // the 500 logs one console error on purpose
  let calls = 0;
  await page.route("**/api/security", async (route) => {
    calls += 1;
    if (calls === 1) await route.fulfill({ status: 500, json: { ok: false } });
    else await route.fallback();
  });
  await page.goto("/#/security");
  await expect(page.getByRole("alert")).toContainText("The recorded data did not load.");
  await expectAxeClean(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("headline-count")).toHaveText("0");
});
