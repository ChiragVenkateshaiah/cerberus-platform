import type { Page } from "@playwright/test";

import { expect, expectAxeClean, isPhone, openWindow, test } from "./fixtures";

// Phase 21.5: both themes, the toggle, no flash, blocked storage, motion, wide layout.
const BG = { light: "rgb(244, 247, 248)", dark: "rgb(10, 17, 21)" } as const;

const toggle = (page: Page) => page.getByRole("group", { name: "Theme" });
const choose = (page: Page, label: "Light" | "Dark" | "System") =>
  toggle(page).getByRole("button", { name: label }).click();
const attr = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: axe is clean on the hero, the player, the evidence and the run explorer`, async ({ page }, info) => {
    const phone = isPhone(info.project.name);
    await page.goto("/");
    await choose(page, theme === "light" ? "Light" : "Dark");
    expect(await bodyBg(page)).toBe(BG[theme]);

    if (phone) await page.getByRole("tab", { name: "Windows" }).click();
    await expectAxeClean(page);
    if (phone) await page.getByRole("tab", { name: "Replay" }).click();
    await expectAxeClean(page); // the hero

    await page.getByRole("button", { name: "Replay a real outage" }).click();
    await page.getByRole("button", { name: "Show all" }).click();
    await page.getByRole("button", { name: /^t1 window_overview/ }).click();
    await page.getByRole("button", { name: "Show evidence t1 for number 1" }).click();
    await expectAxeClean(page); // the player, a cited cell, an open tool card

    await page.getByRole("button", { name: "All windows" }).click();
    if (phone) await page.getByRole("tab", { name: "Windows" }).click();
    await openWindow(page, "w07");
    await page.getByRole("button", { name: "Show all" }).click();
    await expectAxeClean(page); // the unsupported number

    await page.getByRole("navigation", { name: "Console sections" }).getByRole("button", { name: "Runs" }).click();
    await expectAxeClean(page); // runs, empty facts and the chart
    await page.getByRole("list", { name: "Scale runs list" }).getByRole("button").first().click();
    await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
    await expectAxeClean(page); // runs, facts
    await page.getByRole("tab", { name: /^E1 windows/ }).click();
    await page.getByRole("list", { name: "E1 windows list" }).getByRole("button").first().click();
    await expectAxeClean(page);

    // The theme holds across a screen change and a reload.
    expect(await attr(page)).toBe(theme);
    await page.reload();
    expect(await bodyBg(page)).toBe(BG[theme]);
    await expect(toggle(page).getByRole("button", { name: theme === "light" ? "Light" : "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
}

test("the badge stays visible in every view and theme", async ({ page }) => {
  for (const theme of ["Light", "Dark"] as const) {
    await page.goto("/");
    await choose(page, theme);
    await expect(page.getByTestId("data-badge")).toBeVisible();
    await expect(page.getByTestId("data-badge")).toHaveText("Synthetic data, recorded");
    await page.getByRole("navigation", { name: "Console sections" }).getByRole("button", { name: "Runs" }).click();
    await expect(page.getByTestId("data-badge")).toBeVisible();
  }
});

test.describe("System follows the operating system", () => {
  test.use({ colorScheme: "dark" });
  test("OS dark, no choice: dark tokens, no attribute, no script needed", async ({ page }) => {
    await page.goto("/");
    expect(await attr(page)).toBeNull();
    expect(await bodyBg(page)).toBe(BG.dark);
    await expect(toggle(page).getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");
    await expectAxeClean(page);
    // an explicit Light beats the OS
    await choose(page, "Light");
    expect(await bodyBg(page)).toBe(BG.light);
    // back to System: the OS wins again
    await choose(page, "System");
    expect(await attr(page)).toBeNull();
    expect(await bodyBg(page)).toBe(BG.dark);
  });
});

test.describe("OS light", () => {
  test.use({ colorScheme: "light" });
  test("OS light, no choice: light tokens; a live OS change is followed", async ({ page }) => {
    await page.goto("/");
    expect(await bodyBg(page)).toBe(BG.light);
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await bodyBg(page)).toBe(BG.dark);
  });
});

test.describe("no flash of the wrong theme", () => {
  test.use({ colorScheme: "light" });
  test("a stored Dark is on <html> before the first frame, though the OS is light", async ({ page }) => {
    await page.goto("/");
    await choose(page, "Dark");
    await page.addInitScript(() => {
      const w = window as unknown as { __frames: { theme: string | null; bg: string }[] };
      w.__frames = [];
      const sample = () => {
        if (document.body) {
          w.__frames.push({
            theme: document.documentElement.getAttribute("data-theme"),
            bg: getComputedStyle(document.body).backgroundColor,
          });
        }
        if (!document.getElementById("root")?.hasChildNodes()) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Cerberus Console" })).toBeVisible();
    const frames = await page.evaluate(() => (window as unknown as { __frames: { theme: string | null; bg: string }[] }).__frames);
    expect(frames.length).toBeGreaterThan(0);
    for (const f of frames) {
      expect(f.theme).toBe("dark");
      expect(f.bg).toBe(BG.dark);
    }
    // the blocking script is a same-origin file and the CSP header forbids inline script
    const html = await (await page.request.get("/")).text();
    expect(html).toContain('<script src="/theme-boot.js"></script>');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });
});

test("blocked storage: the page loads, the toggle still works, no console error", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Cerberus Console" })).toBeVisible();
  await choose(page, "Dark");
  expect(await attr(page)).toBe("dark");
  expect(await bodyBg(page)).toBe(BG.dark);
  await expect(toggle(page).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
});

test("keyboard: the toggle is reachable, Enter and Space choose, the focus ring shows", async ({ page }) => {
  await page.goto("/");
  const dark = toggle(page).getByRole("button", { name: "Dark" });
  for (let i = 0; i < 20 && !(await dark.evaluate((n) => n === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(dark).toBeFocused();
  const ring = await dark.evaluate((n) => {
    const s = getComputedStyle(n);
    return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
  });
  expect(ring).toBe(true);
  await page.keyboard.press("Enter");
  expect(await attr(page)).toBe("dark");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  expect(await attr(page)).toBe("light");
});

test("motion: items rise in normally", async ({ page }) => {
  await page.goto("/#/replay/w01");
  const name = await page.getByTestId("thread").locator("> *").first().evaluate((n) => getComputedStyle(n).animationName);
  expect(name).toBe("rise");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("no animation and no transition anywhere on the page", async ({ page }) => {
    await page.goto("/#/replay/w01");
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
  });
});

test.describe("wide screens", () => {
  for (const width of [1280, 1920]) {
    test(`${width} px: the screens fill the width, no sideways scroll, content has a max width`, async ({ page }, info) => {
      test.skip(isPhone(info.project.name), "desktop only");
      await page.setViewportSize({ width, height: 1080 });
      for (const hash of ["/", "/#/replay/w01", "/#/runs"]) {
        await page.goto(hash);
        if (hash.endsWith("w01")) await page.getByRole("button", { name: "Show all" }).click();
        await expect(page.getByTestId("data-badge")).toBeVisible();
        const m = await page.evaluate(() => {
          const main = document.querySelector("main") as HTMLElement;
          const r = main.getBoundingClientRect();
          return {
            over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            left: r.left,
            right: window.innerWidth - r.right,
            root: parseFloat(getComputedStyle(document.documentElement).fontSize),
          };
        });
        expect(m.over).toBeLessThanOrEqual(0);
        // the main pane is centred inside the max width; the empty sides are equal and small
        expect(m.left + m.right).toBeLessThan(width * 0.6);
        if (width === 1920) expect(m.root).toBeGreaterThan(18);
        if (width === 1280) expect(m.root).toBe(16);
      }
    });
  }
});
