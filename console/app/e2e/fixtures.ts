import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

// Every test fails on a CSP violation, a console error, a page error, a dialog or a request
// that leaves the origin. The listener is installed before any page script runs.
type Guard = { csp: string[]; errors: string[]; external: string[]; allowCsp: boolean };

export const test = base.extend<{ guard: Guard }>({
  guard: [
    async ({ page, baseURL }, use) => {
      const guard: Guard = { csp: [], errors: [], external: [], allowCsp: false };
      await page.addInitScript(() => {
        const w = window as unknown as { __csp: string[] };
        w.__csp = [];
        document.addEventListener("securitypolicyviolation", (e) => {
          w.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sample}`.trim());
        });
      });
      page.on("console", (m) => {
        if (m.type() === "error") guard.errors.push(m.text());
      });
      page.on("pageerror", (e) => guard.errors.push(e.message));
      page.on("dialog", (d) => {
        guard.errors.push(`dialog: ${d.message()}`);
        void d.dismiss();
      });
      page.on("request", (r) => {
        if (!r.url().startsWith(String(baseURL)) && !r.url().startsWith("data:")) {
          guard.external.push(r.url());
        }
      });
      await use(guard);
      guard.csp.push(...(await readViolations(page)));
      // allowCsp: the test causes or records violations on purpose (they also log console errors).
      if (!guard.allowCsp) {
        expect(guard.csp, "CSP violations").toEqual([]);
        expect(guard.errors, "console errors").toEqual([]);
      }
      expect(guard.external, "requests outside the origin").toEqual([]);
    },
    { auto: true },
  ],
});

export async function readViolations(page: Page): Promise<string[]> {
  if (page.isClosed()) return [];
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

/** Zero serious or critical axe violations on the page as it is now. */
export async function expectAxeClean(page: Page) {
  // Let every finite animation and transition end: axe reads the colours as they are painted, and a
  // fade or a colour transition in flight gives a false contrast failure. A skeleton shimmer is
  // infinite and does not count.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page }).analyze();
  const bad = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
    "axe serious or critical violations",
  ).toEqual([]);
}

export { expect };
export const isPhone = (name: string) => name === "phone-390";

/** Open a window by id the way a user does: the library button (on a phone: Windows tab first). */
export async function openWindow(page: Page, id: string) {
  await page.getByRole("button", { name: new RegExp(`^${id}`) }).click();
  await expect(page.getByRole("heading", { name: `Replay of window ${id}` })).toBeVisible();
}
