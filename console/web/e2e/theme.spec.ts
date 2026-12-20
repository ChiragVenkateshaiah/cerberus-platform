import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockingViolations, connect, FAKE_REPLY, newSessionWithTurn } from "./helpers";

// ADR 0040 D2, D6. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The web follows the system colour
// scheme (styles.css); it has no toggle. Light and dark are set with emulateMedia. On the connect view, the
// chat view and an open confirm dialog: the text and the controls show, the focus ring shows, axe has 0
// serious and 0 critical violations, and the page has no CSP violation.

const DELETE_TITLE = "Delete this session?";

/** The page loads with the CSP listener of connect.spec.ts and helpers.ts, so a violation is recorded. */
async function openConnect(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
    });
  });
  await page.goto("/#/investigator");
  await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

/** True when the element has the focus, the browser shows the focus state, and the outline is 2 px or more. */
async function ringShows(locator: Locator): Promise<boolean> {
  return locator.evaluate((n) => {
    const s = getComputedStyle(n);
    return (
      n === document.activeElement &&
      n.matches(":focus-visible") &&
      s.outlineStyle !== "none" &&
      parseFloat(s.outlineWidth) >= 2
    );
  });
}

/**
 * Gives the element the focus by keyboard. A click or a script focus does not always show the focus ring on a
 * button, so Shift+Tab and Tab move the focus to the element the way a keyboard user does.
 */
async function focusByKeyboard(page: Page, locator: Locator): Promise<void> {
  await locator.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
}

/** The colour scheme that the test set is the one the page sees. */
async function schemeIs(page: Page, scheme: "light" | "dark"): Promise<boolean> {
  return page.evaluate((s) => matchMedia(`(prefers-color-scheme: ${s})`).matches, scheme);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} colour scheme`, () => {
    test.use({ colorScheme: scheme });

    test("connect view: text, field and button show, the focus ring shows, axe is clean, no CSP violation", async ({
      page,
    }) => {
      await openConnect(page);
      expect(await schemeIs(page, scheme)).toBe(true);
      await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
      const field = page.getByLabel("Access token");
      await expect(field).toBeVisible();
      const button = page.getByRole("button", { name: "Connect", exact: true });
      await expect(button).toBeVisible();
      await field.focus();
      expect(await ringShows(field)).toBe(true);
      expect(await blockingViolations(page)).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });

    test("chat view: text and controls show, the focus ring shows, axe is clean, no CSP violation", async ({
      page,
    }) => {
      await connect(page);
      await newSessionWithTurn(page, "theme check");
      expect(await schemeIs(page, scheme)).toBe(true);
      await expect(page.getByRole("log", { name: "Timeline" })).toContainText(FAKE_REPLY);
      await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
      const newSession = page.getByRole("button", { name: "New session", exact: true });
      await expect(newSession).toBeVisible();
      await focusByKeyboard(page, newSession);
      expect(await ringShows(newSession)).toBe(true);
      expect(await blockingViolations(page)).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });

    test("open confirm dialog: text and controls show, the focus ring shows, axe is clean, no CSP violation", async ({
      page,
    }) => {
      await connect(page);
      await newSessionWithTurn(page, "theme dialog");
      await page.getByRole("button", { name: "Delete session", exact: true }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(DELETE_TITLE)).toBeVisible();
      const no = dialog.getByRole("button", { name: "No", exact: true });
      const yes = dialog.getByRole("button", { name: "Yes", exact: true });
      await expect(no).toBeVisible();
      await expect(yes).toBeVisible();
      await focusByKeyboard(page, no);
      expect(await ringShows(no)).toBe(true);
      expect(await blockingViolations(page)).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });
  });
}

// The Replay screen: the player with its controls, the cited cell and the open tool card, in each colour scheme.
for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} colour scheme, replay`, () => {
    test.use({ colorScheme: scheme });

    test("replay player: text and controls show, the focus ring shows, axe is clean, no CSP violation", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        (window as unknown as { __csp: string[] }).__csp = [];
        document.addEventListener("securitypolicyviolation", (e) => {
          (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
        });
      });
      await page.goto("/#/replay/w01");
      await expect(page.getByRole("heading", { name: "Replay of window w01" })).toBeVisible();
      expect(await schemeIs(page, scheme)).toBe(true);
      await expect(page.getByTestId("live")).toBeAttached();
      const controls = page.getByRole("group", { name: "Replay controls" });
      const step = controls.getByRole("button", { name: "Step", exact: true });
      await expect(step).toBeVisible();
      await focusByKeyboard(page, step);
      expect(await ringShows(step)).toBe(true);
      await controls.getByRole("button", { name: "Show all", exact: true }).click();
      await page.getByRole("button", { name: /^t1 window_overview/ }).click();
      await page.getByRole("button", { name: "Show evidence t1 for number 1", exact: true }).click();
      await expect(page.getByTestId("evidence")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });
  });
}

// The Runs screen (ADR 0040 D2): a run open with its facts and its chart. The focus ring shows on the open row, and
// axe and the CSP are clean, in each colour scheme.
const THEME_RUN = "exercise-20261007T145442Z";
for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} colour scheme, runs`, () => {
    test.use({ colorScheme: scheme });

    test("runs: text and controls show, the focus ring shows on the open row, axe is clean, no CSP violation", async ({
      page,
    }) => {
      await openConnect(page);
      await page.goto(`/#/runs/${THEME_RUN}`);
      await expect(page.getByRole("heading", { name: "Run explorer" })).toBeVisible();
      expect(await schemeIs(page, scheme)).toBe(true);
      const open = page.getByRole("list", { name: "Run list" }).getByRole("button", { name: new RegExp(`^${THEME_RUN}`) });
      await expect(open).toBeVisible();
      await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
      await expect(page.getByRole("figure")).toBeVisible();
      await focusByKeyboard(page, open);
      expect(await ringShows(open)).toBe(true);
      expect(await blockingViolations(page)).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });
  });
}

// The page follows the system scheme while it is open: a change of the OS setting reaches the colours (styles.css).
test("a change of the system colour scheme while the page is open is followed", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openConnect(page);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(11, 17, 32)");
  expect(await cspViolations(page)).toEqual([]);
});
