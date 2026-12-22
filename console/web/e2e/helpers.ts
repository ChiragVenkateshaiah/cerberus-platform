import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ADR 0040 D2. Runs locally and in CI (job web-e2e) (playwright.config.ts): shared by the keyboard and the axe specs. The token is read
// from the throwaway HOME and never printed. The AWS reads are answered by page.route, so no AWS call is made.

// The throwaway HOME of this run, set by playwright.config.ts (WEB_E2E_HOME).
export const TOKEN_FILE = join(process.env.WEB_E2E_HOME ?? "", ".cerberus", "console.token");
// Source: the scripted reply of FakeAdapter in console/cerberus_investigator/adapter.py.
export const FAKE_REPLY = "This is a scripted reply from the fake model.";
// Long enough to scroll in the AWS panel at 1280 by 800.
export const LONG_TEXT = Array.from({ length: 200 }, (_, i) => `aws row ${i}`).join("\n");

/** The serious and critical violations of the page, as one line each. An empty list passes. No rule is disabled. */
export async function blockingViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.nodes.length} node(s)`);
}

/** Opens the page, pastes the token and connects. The composer has the focus after Connect. */
export async function connect(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
    });
  });
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const input = page.getByLabel("Access token");
  await input.fill(token);
  await input.press("Enter");
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
}

/**
 * Sends one message and waits for the scripted reply. Then it waits for Send to be enabled: the composer
 * stays busy until the event stream closes, so the next action (New session, Sessions) is not refused.
 */
export async function turn(page: Page, text: string): Promise<void> {
  const draft = page.getByLabel("Message", { exact: true });
  await draft.focus();
  await draft.pressSequentially(text);
  await draft.press("Enter");
  // 15 s: the parallel tests share one server, so a turn can be slower than the default 5 s.
  await expect(page.getByRole("log", { name: "Timeline" })).toContainText(FAKE_REPLY, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 15_000 });
}

/** A new session with one turn, so the session lists and the delete confirm have data. */
export async function newSessionWithTurn(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: "New session", exact: true }).click();
  await turn(page, text);
}

/** The AWS reads are answered here. Each request is recorded, and no request reaches AWS. */
export async function mockAws(page: Page): Promise<string[]> {
  const calls: string[] = [];
  await page.route(/\/api\/inv\/aws\//, async (route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname + url.search);
    const command = url.pathname.split("/").at(-1) ?? "";
    const source = command === "status" ? "live" : "recorded";
    const body = { ok: true, command, source, available: true, text: LONG_TEXT };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return calls;
}

/** Adds two models to the real list, so the model Select is enabled. The extra ids are not sent in a turn. */
export async function withExtraModels(page: Page): Promise<void> {
  await page.route(/\/api\/inv\/models$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { ok: boolean; models: unknown[] };
    body.models = [
      ...body.models,
      { id: "e2e-second", label: "Second model", eval_status: "passed" },
      { id: "e2e-third", label: "Third model", eval_status: "passed" },
    ];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}
