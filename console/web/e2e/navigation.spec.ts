import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { connect, FAKE_REPLY, turn } from "./helpers";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The shell's section buttons against the real
// server: the Investigator token and the chat survive a round trip through the other screens, the token shows on no
// screen, the synthetic badge stays visible, and the section buttons work from the keyboard alone.

const TOKEN_FILE = join(tmpdir(), "cerberus-web-e2e-home", ".cerberus", "console.token");
const BADGE = "Synthetic data, recorded";
// Each screen has one role and name that prove it renders. Investigator is connected in the round trip, so its
// Connect heading is gone; its chat log ("Timeline") is the proof there.
const SECTIONS = [
  { label: "Replay", hash: "#/replay", role: "heading", name: "Watch an incident investigation, step by step" },
  { label: "Runs", hash: "#/runs", role: "heading", name: "Run explorer" },
  { label: "Security", hash: "#/security", role: "heading", name: "Security checks" },
  { label: "Investigator", hash: "#/investigator", role: "log", name: "Timeline" },
] as const;

const nav = (page: Page) => page.getByRole("navigation", { name: "Console sections" });
const sectionButton = (page: Page, label: string) => nav(page).getByRole("button", { name: label, exact: true });

// Every place the page can keep or show the token: storage, cookies, the URL, the markup and the value of every
// input and textarea. The same check as connect.spec.ts, copied here so this spec reads on its own.
async function tokenExposure(page: Page, secret: string) {
  return page.evaluate((needle) => {
    const entries = (s: Storage) =>
      Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i) ?? "")}`);
    return {
      storage: [...entries(localStorage), ...entries(sessionStorage)].some((e) => e.includes(needle)),
      cookie: document.cookie.includes(needle),
      url: location.href.includes(needle),
      markup: document.documentElement.outerHTML.includes(needle),
      inputs: Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")).some(
        (el) => el.value.includes(needle),
      ),
    };
  }, secret);
}

/** Tab until the target has the focus, at most 12 presses. A keyboard user reaches a control this way. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 12 && !(await target.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("the token and the chat survive a round trip through every screen, and the token shows on none", async ({ page }) => {
  await connect(page);
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  expect(token.length).toBeGreaterThanOrEqual(32);
  await turn(page, "round trip");

  for (const section of SECTIONS) {
    await sectionButton(page, section.label).click();
    await expect(page).toHaveURL(new RegExp(`${section.hash}$`));
    await expect(sectionButton(page, section.label)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole(section.role, { name: section.name })).toBeVisible();
    await expect(page.locator("header").getByText(BADGE, { exact: true })).toBeVisible();
    expect(await tokenExposure(page, token)).toEqual({
      storage: false,
      cookie: false,
      url: false,
      markup: false,
      inputs: false,
    });
  }

  // Back on the Investigator: the chat of the round trip is still there and the composer still takes input.
  await expect(page.getByRole("log", { name: "Timeline" })).toContainText(FAKE_REPLY);
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
});

test("keyboard only: Tab moves across the section buttons, and Enter opens each screen", async ({ page }) => {
  await page.goto("/#/replay");
  const replay = sectionButton(page, "Replay");
  await tabTo(page, replay);
  expect(await replay.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");

  await page.keyboard.press("Tab");
  await expect(sectionButton(page, "Runs")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/runs$/);

  await page.keyboard.press("Tab");
  await expect(sectionButton(page, "Security")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/security$/);
  await expect(page.getByRole("heading", { level: 2, name: "Security checks" })).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(sectionButton(page, "Investigator")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/investigator$/);
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
  await expect(sectionButton(page, "Investigator")).toHaveAttribute("aria-current", "page");
});
