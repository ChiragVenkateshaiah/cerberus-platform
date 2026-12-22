import { expect, test, type Page } from "@playwright/test";

// ADR 0040 D6 proof. The server enforces require-trusted-types-for 'script'. The default policy
// in dist/tt-allow.js must let Solid render and Kobalte open a dialog, with no violation, and
// must refuse an innerHTML string that is not in the build allow-list.

async function openProbe(page: Page, hash: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective);
    });
  });
  await page.goto(`/e2e/probe.html#${hash}`);
  return errors;
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

test("the default policy is installed before the page renders", async ({ page }) => {
  await openProbe(page, "plain");
  const installed = await page.evaluate(() => trustedTypes.defaultPolicy !== null);
  expect(installed).toBe(true);
  await expect(page.locator("#root p")).toHaveText("Probe line.");
});

test("a one-line Solid page renders with no violation and no console error", async ({ page }) => {
  const errors = await openProbe(page, "plain");
  await expect(page.locator("#root p")).toHaveText("Probe line.");
  expect(await cspViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a Solid page with elements and an opened Kobalte AlertDialog has no violation", async ({ page }) => {
  const errors = await openProbe(page, "alert");
  await expect(page.locator("#root h1")).toHaveText("Probe page");
  await page.getByRole("button", { name: "open alert" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toContainText("A fixed line of text.");
  expect(await cspViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("an innerHTML string that is not in the allow-list is refused", async ({ page }) => {
  await openProbe(page, "plain");
  await expect(page.locator("#root p")).toHaveText("Probe line.");
  const result = await page.evaluate(() => {
    try {
      document.body.innerHTML = "<b>not in the list</b>";
      return "accepted";
    } catch (e) {
      return (e as Error).name;
    }
  });
  expect(result).toBe("TypeError");
  expect(await page.evaluate(() => document.body.querySelector("b"))).toBeNull();
});

test("an element that would run script is refused through innerHTML", async ({ page }) => {
  await openProbe(page, "plain");
  await expect(page.locator("#root p")).toHaveText("Probe line.");
  const result = await page.evaluate(() => {
    try {
      document.body.insertAdjacentHTML("beforeend", "<img src=x onerror=alert(1)>");
      return "accepted";
    } catch (e) {
      return (e as Error).name;
    }
  });
  expect(result).toBe("TypeError");
  expect(await page.evaluate(() => document.querySelector("img"))).toBeNull();
});
