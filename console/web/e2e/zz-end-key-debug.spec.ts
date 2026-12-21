import { expect, test, type Page } from "@playwright/test";
import { connect, withExtraModels } from "./helpers";

// TEMPORARY CI DEBUG HARNESS for the flaky End case of keyboard.spec.ts ("Home and End jump to the first and
// the last model"). Branch debug-end-key-flake only. This file is never merged. It repeats the same steps
// 60 times, with a trace on, and attaches an in-page log of every End press (keydown, focus, option ids,
// DOM mutations of the listbox) from before the press to 1 s after it.

test.use({ trace: "on" });

const RUNS = 60;
const RECORD_MS = 1000;

/** The helpers of keyboard.spec.ts, copied as they are, so this file stands alone. */
async function optionEdgeIsHighlighted(page: Page, edge: "first" | "last"): Promise<boolean> {
  return page.evaluate((which) => {
    const active = document.activeElement;
    const current =
      active?.getAttribute("role") === "option"
        ? active.id
        : (document.querySelector('[role="listbox"]')?.getAttribute("aria-activedescendant") ?? null);
    const options = document.querySelectorAll('[role="listbox"] [role="option"]');
    if (current === null || options.length === 0) return false;
    const target = which === "first" ? options[0] : options[options.length - 1];
    return target.id === current;
  }, edge);
}

async function firstIsHighlighted(page: Page): Promise<boolean> {
  return optionEdgeIsHighlighted(page, "first");
}

async function lastIsHighlighted(page: Page): Promise<boolean> {
  return optionEdgeIsHighlighted(page, "last");
}

async function optionHasFocus(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("option");
}

/**
 * Installs the probe on the page. It logs the keydown events (capture and bubble phase), a snapshot every
 * 100 ms, and the DOM mutations that touch the listbox. The probe stops RECORD_MS after the End press.
 * Each entry has t, the milliseconds since the probe was installed.
 */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Entry = Record<string, unknown>;
    interface Probe {
      log: Entry[];
      snap: (label: string) => void;
      stop: () => void;
    }
    const w = window as unknown as { __endProbe: Probe };
    const t0 = performance.now();
    const at = () => Math.round(performance.now() - t0);
    const describe = (node: EventTarget | null) => {
      if (!(node instanceof Element)) return node instanceof Node ? { node: node.nodeName } : null;
      return { tag: node.tagName, role: node.getAttribute("role"), id: node.id || null };
    };
    const inList = (node: Node | null) =>
      node instanceof Element && (node.matches('[role="listbox"], [role="option"]') || node.closest('[role="listbox"]') !== null);
    const log: Entry[] = [];
    const snap = (label: string) => {
      const listbox = document.querySelector('[role="listbox"]');
      const options = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]'));
      log.push({
        t: at(),
        label,
        active: describe(document.activeElement),
        listboxFound: listbox !== null,
        ariaActiveDescendant: listbox?.getAttribute("aria-activedescendant") ?? null,
        optionCount: options.length,
        optionIds: options.map((o) => o.id),
        optionDataKeys: options.map((o) => o.getAttribute("data-key")),
        optionSelected: options.map((o) => o.getAttribute("aria-selected")),
      });
    };
    const onKey = (phase: string) => (e: KeyboardEvent) => {
      log.push({
        t: at(),
        label: "keydown",
        phase,
        key: e.key,
        defaultPrevented: e.defaultPrevented,
        target: describe(e.target),
      });
    };
    const onCapture = onKey("capture");
    const onBubble = onKey("bubble");
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble, false);
    const observer = new MutationObserver((records) => {
      for (const m of records) {
        const touchesList = inList(m.target) || Array.from(m.addedNodes).some(inList) || Array.from(m.removedNodes).some(inList);
        if (!touchesList) continue;
        log.push({
          t: at(),
          label: "mutation",
          type: m.type,
          attributeName: m.attributeName ?? null,
          oldValue: m.oldValue ?? null,
          target: describe(m.target),
          added: Array.from(m.addedNodes).map(describe),
          removed: Array.from(m.removedNodes).map(describe),
        });
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true });
    const sampler = window.setInterval(() => snap("tick"), 100);
    w.__endProbe = {
      log,
      snap,
      stop: () => {
        window.clearInterval(sampler);
        observer.disconnect();
        window.removeEventListener("keydown", onCapture, true);
        window.removeEventListener("keydown", onBubble, false);
        log.push({ t: at(), label: "probe-stopped" });
      },
    };
    snap("installed");
  });
}

async function readProbe(page: Page): Promise<unknown[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __endProbe?: { log: unknown[] } };
    return w.__endProbe?.log ?? [];
  });
}

test.describe("model select Home and End, CI debug harness", () => {
  for (let run = 1; run <= RUNS; run += 1) {
    test(`Home and End jump to the first and the last model, run ${run} of ${RUNS}`, async ({ page }, testInfo) => {
      await withExtraModels(page);
      await connect(page);
      const trigger = page.getByRole("button", { name: /^Model/ });
      await trigger.focus();
      await page.keyboard.press("Enter");
      await optionHasFocus(page);
      await expect.poll(() => firstIsHighlighted(page)).toBe(true);
      await installProbe(page);
      try {
        await page.keyboard.press("End");
        // The probe takes its after-press snapshot now, and stops itself RECORD_MS later.
        await page.evaluate((recordMs) => {
          const w = window as unknown as { __endProbe: { snap: (l: string) => void; stop: () => void } };
          w.__endProbe.snap("after-end-press");
          window.setTimeout(() => w.__endProbe.stop(), recordMs);
        }, RECORD_MS);
        await expect.poll(() => lastIsHighlighted(page)).toBe(true);
      } finally {
        const log = await readProbe(page);
        await testInfo.attach(`end-key-log-run-${run}.json`, {
          body: JSON.stringify(
            { run, recordMs: RECORD_MS, log },
            null,
            2,
          ),
          contentType: "application/json",
        });
      }
    });
  }
});
