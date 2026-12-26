import { expect, test } from "@playwright/test";
import { connect } from "./helpers";

// ADR 0040 D2; B5 in docs/guides/m1-verification.md. Runs locally (make web-e2e) and in CI (job web-e2e); not in make verify.
// The demo question of the fake model (console/cerberus_investigator/adapter.py, DEMO_FAILED_TRIGGER) against the real server:
// the real tool refuses the malformed run id, so one failed block shows and it opens by default.

const DEMO = "demo: failed tool";
// Source: FAILED_ANSWER in console/cerberus_investigator/adapter.py.
const FAILED_ANSWER = "The tool could not read that record, so I cannot say.";

test("the demo question shows one failed tool block that opens by default", async ({ page }) => {
  await connect(page);
  const draft = page.getByLabel("Message", { exact: true });
  await draft.pressSequentially(DEMO);
  await draft.press("Enter");

  const log = page.getByRole("log", { name: "Timeline" });
  await expect(log).toContainText(FAILED_ANSWER, { timeout: 15_000 });
  const failed = log.getByRole("button", { name: /^Tool run failed / });
  await expect(failed).toHaveCount(1);
  await expect(failed).toHaveAttribute("aria-expanded", "true");
  const body = page.locator(`[id="${await failed.getAttribute("aria-controls")}"]`);
  await expect(body).toContainText("Not an allowed command.");
});
