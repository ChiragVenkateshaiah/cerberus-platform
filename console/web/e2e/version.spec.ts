import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, expectAxeClean, test } from "./fixtures";

// 21.21 S2. The footer shows the release line from the repo VERSION at build time: "Cerberus <VERSION> <Codename> (<stability>)".
// The expected text is read here from the repo files, not copied. The codename is the names row of the MAJOR.MINOR
// of VERSION (the same rule as tools/version/check.py: no patch, no pre-release). Runs locally (make web-e2e) and in CI
// (job web-e2e); not in make verify. The guard in fixtures.ts fails on a CSP violation.

// This file is console/web/e2e/version.spec.ts. Three steps up is the repo root.
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const version = readFileSync(`${ROOT}VERSION`, "utf8").trim();
const names = JSON.parse(readFileSync(`${ROOT}docs/releases/releases.json`, "utf8")) as {
  version: string;
  codename: string;
  stability: string;
}[];
const minor = version.split("-")[0].split(".").slice(0, 2).join(".");
const row = names.find((r) => r.version === minor);
const EXPECTED = `Cerberus ${version} ${row?.codename} (${row?.stability})`;

test.describe("footer version", () => {
  test("the names row exists for the VERSION minor", () => {
    expect(row, `no names row for ${minor}`).toBeDefined();
  });

  for (const width of [1280, 360]) {
    test(`the footer shows the release line at ${width} px, with no overflow`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/#/replay");
      const footer = page.locator("footer");
      await expect(footer.locator("span")).toHaveText(EXPECTED);
      await expect(footer).toBeVisible();
      // The footer text wraps inside its box: it does not push the page sideways.
      const fits = await footer.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits, "footer overflows its box").toBe(true);
      const pageFits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      expect(pageFits, "page scrolls sideways").toBe(true);
    });

    test(`axe has no serious or critical violation with the footer at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/#/replay");
      await expect(page.locator("footer span")).toHaveText(EXPECTED);
      await expectAxeClean(page);
    });
  }
});
