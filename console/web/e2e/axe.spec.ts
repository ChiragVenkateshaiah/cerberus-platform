import { expect, test } from "@playwright/test";
import { blockingViolations, connect, mockAws, newSessionWithTurn, withExtraModels } from "./helpers";

// ADR 0040 D2. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify. The axe scan of the connect view, the
// chat view and each dialog or panel open, at a desktop width and a phone width. The gate is 0 serious and 0
// critical violations. No rule is disabled. Each fixed name of a control is checked by its own rule.

const VIEWPORTS = [
  { name: "desktop 1280", width: 1280, height: 800 },
  { name: "phone 390", width: 390, height: 844 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`axe at ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test("connect view has no serious or critical violation", async ({ page }) => {
      await page.goto("/#/investigator");
      await expect(page.getByRole("heading", { name: "Connect" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("chat view with a turn has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe check");
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("chat view with the tool blocks open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe tools");
      // /tools opens every tool block (card 21.20d), so the open body is scanned too.
      const draft = page.getByLabel("Message", { exact: true });
      await draft.pressSequentially("/tools");
      await draft.press("Enter");
      await expect(page.getByRole("log", { name: "Timeline" }).getByRole("button", { name: /^Tool / }).first()).toHaveAttribute("aria-expanded", "true");
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("delete confirm open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe delete");
      await page.getByRole("button", { name: "Delete session", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("live status confirm open has no serious or critical violation", async ({ page }) => {
      await mockAws(page);
      await connect(page);
      await page.getByRole("button", { name: "Status", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("sessions panel open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await newSessionWithTurn(page, "axe sessions");
      await page.getByRole("button", { name: "Sessions", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Sessions" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("command palette open has no serious or critical violation", async ({ page }) => {
      await connect(page);
      await page.getByRole("button", { name: "Commands (Ctrl+K)" }).click();
      await expect(page.getByRole("dialog", { name: "Commands" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("AWS view open has no serious or critical violation", async ({ page }) => {
      await mockAws(page);
      await connect(page);
      await page.getByRole("main").getByRole("button", { name: "Runs", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Runs" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });

    test("model select open has no serious or critical violation", async ({ page }) => {
      await withExtraModels(page);
      await connect(page);
      await page.getByRole("button", { name: /^Model/ }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("option").first()).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });
  });
}

// The Replay screen (ADR 0040 D2): the hero, the library, the player with a cited cell and an open tool card, the
// unsupported number, the stopped notice and the not-found notice, at both widths and both colour schemes. The same
// gate: 0 serious and 0 critical violations, and no rule is disabled.
for (const viewport of VIEWPORTS) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`replay at ${viewport.name}, ${scheme}`, () => {
      test.use({ colorScheme: scheme });
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
      });

      test("hero has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/replay");
        await expect(page.getByRole("button", { name: "Replay an incident" })).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("library has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/replay");
        if (viewport.width < 768) await page.getByRole("group", { name: "Console views" }).getByRole("button", { name: "Windows", exact: true }).click();
        await expect(page.getByRole("button", { name: /^w08/ })).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("player with a cited cell and an open tool card has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/replay/w01");
        await page.getByRole("group", { name: "Replay controls" }).getByRole("button", { name: "Show all", exact: true }).click();
        await page.getByRole("button", { name: /^t1 window_overview/ }).click();
        await page.getByRole("button", { name: "Show evidence t1 for number 1", exact: true }).click();
        await expect(page.getByTestId("evidence")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("unsupported number and stopped notice have no serious or critical violation", async ({ page }) => {
        await page.goto("/#/replay/w07");
        await page.getByRole("group", { name: "Replay controls" }).getByRole("button", { name: "Show all", exact: true }).click();
        await expect(page.locator("[data-unsupported]")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
        await page.goto("/#/replay/w04");
        await page.getByRole("group", { name: "Replay controls" }).getByRole("button", { name: "Show all", exact: true }).click();
        await expect(page.getByRole("group", { name: "Stopped window" })).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("not-found notice has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/replay/w99");
        await expect(page.getByText("That window is not in the loaded list.")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });
    });
  }
}

// The Runs screen (ADR 0040 D2): each group, a run or a window open, and the scale chart's table, at both widths and both
// colour schemes. The same gate: 0 serious and 0 critical violations, and no rule is disabled.
const RUNS_RUN = "exercise-20261007T145442Z";
for (const viewport of VIEWPORTS) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`runs at ${viewport.name}, ${scheme}`, () => {
      test.use({ colorScheme: scheme });
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
      });

      test("scale group has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/runs");
        await expect(page.getByRole("button", { name: /^Scale runs \(/ })).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByRole("list", { name: "Run list" })).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("scale run open, with the chart table open, has no serious or critical violation", async ({ page }) => {
        await page.goto(`/#/runs/${RUNS_RUN}`);
        await expect(page.getByTestId("facts").getByText("Checks", { exact: true })).toBeVisible();
        await page.getByText("Data table of the chart").click();
        await expect(page.getByRole("table")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("launch group has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/runs");
        await page.getByRole("button", { name: /^Launch Day \(/ }).click();
        await expect(page.getByRole("list", { name: "Run list" }).getByRole("button").first()).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("launch run open has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/runs");
        await page.getByRole("button", { name: /^Launch Day \(/ }).click();
        await page.getByRole("list", { name: "Run list" }).getByRole("button").first().click();
        await expect(page.getByTestId("facts")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("E1 group and a window open have no serious or critical violation", async ({ page }) => {
        await page.goto("/#/runs");
        await page.getByRole("button", { name: /^E1 windows \(/ }).click();
        await page.getByRole("button", { name: /^w03/ }).click();
        await expect(page.getByTestId("facts").getByText("Truth", { exact: true })).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });

      test("not-found notice has no serious or critical violation", async ({ page }) => {
        await page.goto("/#/runs/not-a-real-run");
        await expect(page.getByText("That run is not in the loaded list.")).toBeVisible();
        expect(await blockingViolations(page)).toEqual([]);
      });
    });
  }
}
