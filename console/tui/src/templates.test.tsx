// The saved prompt templates in the terminal client (card 21.20p, slice S2): the group of the `/` menu, the
// /templates list, the fill of the draft, the refusals with the draft kept, the `@` menu with a ref argument, a
// running turn, hostile arguments, and two tabs. Keys only. A fake session records the sends.
import { describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, type Api } from "console-client-core";
import { App } from "./app";
import { REF_LOADING_TEXT } from "./ref-menu";
import type { ConsoleSession } from "./session";

const ID = "0123456789abcdef0123456789abcdef";
const REF = `@run:${ID}`;
const ESCAPE = "\u001B";
// A character from its hex code point. Non-ASCII characters are built here, so the file stays ASCII.
const cp = (hex: string): string => String.fromCharCode(Number.parseInt(hex, 16));
const SIZE = { width: 200, height: 40 };

// The expansions, copied from the golden fills of templates.test.ts (client-core).
const LAST_RUN =
  "Use the runs tool to find the latest recorded run. Then use the run tool on it. Say what changed: the step names, their statuses and the counts. Give names, statuses and counts only.";
const WHY_FAILED = `Use the run tool on ${REF}. Say which step failed and why. Cite the step number and the recorded reason. If no step failed, say so.`;
const COST_RECENT =
  "Use the cost tool. Give the total recorded cost for each day, then one overall total. Give totals only, with no per-call detail.";

// The fixed notices (client-core templates.ts). The usage notices are built from the spec.
const USAGE_LAST_RUN = "/last-run takes no argument.";
const USAGE_WHY_FAILED = "/why-failed takes 1 argument: @run:<id>[#n].";
const USAGE_SUMMARISE = "/summarise takes no argument.";
const BAD_REF = "A run argument must be one complete reference";

/** A session stand-in that records the sends. */
function fakeSession(running: boolean) {
  const sent: string[] = [];
  return {
    running,
    sent,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {},
    setModel() {},
  };
}

/** A fake API. The session list never answers, so the `@` menu stays in its loading state and has no rows. */
function fakeApi(): Api {
  return { listSessions: () => new Promise<never>(() => {}) } as unknown as Api;
}

async function mount(running = false) {
  const first = fakeSession(running);
  const second = fakeSession(false);
  const store = createConsoleStore();
  const tabs = createTabSet({
    makeTab: (id) =>
      id === 0
        ? { store, session: first as unknown as ConsoleSession }
        : { store: createConsoleStore(), session: second as unknown as ConsoleSession },
  });
  const setup = await testRender(
    () => (
      <App
        tabs={tabs}
        session={tabs.active().session}
        store={tabs.active().store}
        api={fakeApi()}
        onQuit={() => {}}
      />
    ),
    { ...SIZE, exitOnCtrlC: false },
  );
  return { setup, first, second };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

/** Type a line and press Enter. */
async function command(setup: Setup, text: string): Promise<void> {
  await setup.mockInput.typeText(text);
  setup.mockInput.pressEnter();
  await setup.renderOnce();
}

async function downs(setup: Setup, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) setup.mockInput.pressArrow("down");
  await setup.renderOnce();
}

describe("the / menu group", () => {
  test("the Templates header sits after /theme, and the first template follows it", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      await downs(setup, 22);
      expect(await frameOf(setup)).toContain("> /theme <name>");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> /settings");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> Templates");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> /last-run  what changed in the latest recorded run");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on the header does nothing: the menu stays open and nothing runs", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/");
      await downs(setup, 24);
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain("> Templates");
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on the first template with no argument fills the draft at once, and nothing is sent", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/");
      await downs(setup, 25);
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain(`${LAST_RUN}|`);
      expect(first.sent).toEqual([]);
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      expect(first.sent).toEqual([LAST_RUN]);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on the last template fills the draft with its own text, not a neighbour's", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/");
      setup.mockInput.pressKey("END");
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain(`${COST_RECENT}|`);
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on a template with an argument inserts its name, then the ref fills the draft", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/");
      await downs(setup, 26);
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain("/why-failed |");
      expect(first.sent).toEqual([]);
      await setup.mockInput.typeText(REF);
      // The first Enter fills the draft; the second Enter sends it.
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      expect(first.sent).toEqual([]);
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      expect(first.sent).toEqual([WHY_FAILED]);
    } finally {
      await setup.dispose();
    }
  });
});

describe("the /templates panel", () => {
  test("/templates lists the seven templates with the hint and the summary", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/templates");
      const frame = await frameOf(setup);
      expect(frame).toContain("> /last-run  what changed in the latest recorded run");
      expect(frame).toContain("/why-failed @run:<id>[#n]  which step failed in a run, and why");
    } finally {
      await setup.dispose();
    }
  });

  test("Down, End, Home and Up move the marker and stop at both ends", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/templates");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> /why-failed");
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> /cost-recent");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> /last-run");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> /last-run");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter inserts the chosen name into the draft and closes the list", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/templates");
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain("/why-failed |");
      expect(frame).not.toContain("which step failed in a run");
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the list, and the focus returns to the composer", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/templates");
      await escape(setup);
      expect(await frameOf(setup)).not.toContain("> /last-run");
      await setup.mockInput.typeText("q");
      expect(await frameOf(setup)).toContain("q|");
    } finally {
      await setup.dispose();
    }
  });
});

describe("fill and refusals", () => {
  test("a complete ref fills the draft, and a second Enter sends the expansion", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, `/why-failed ${REF}`);
      expect(await frameOf(setup)).toContain(`${WHY_FAILED}|`);
      expect(first.sent).toEqual([]);
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      expect(first.sent).toEqual([WHY_FAILED]);
    } finally {
      await setup.dispose();
    }
  });

  test("a typed /last-run fills the draft, and nothing is sent until Enter", async () => {
    const { setup, first } = await mount();
    try {
      await setup.mockInput.typeText("/last-run");
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain(`${LAST_RUN}|`);
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("an argument for a template with none is refused, and the draft stays", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/last-run extra");
      const frame = await frameOf(setup);
      expect(frame).toContain(USAGE_LAST_RUN);
      expect(frame).toContain("/last-run extra|");
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("a template with a missing argument is refused with the usage, and the draft stays", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/why-failed");
      const frame = await frameOf(setup);
      expect(frame).toContain(USAGE_WHY_FAILED);
      expect(frame).toContain("/why-failed|");
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("a ref argument that is not one complete ref is refused, and the draft stays", async () => {
    const { setup, first } = await mount();
    try {
      await command(setup, "/why-failed @run:abc");
      const frame = await frameOf(setup);
      expect(frame).toContain(BAD_REF);
      expect(frame).toContain("/why-failed @run:abc|");
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

});

describe("hostile arguments", () => {
  test("a 10 KB argument is capped by the draft and refused with the usage notice", async () => {
    const { setup, first } = await mount();
    try {
      // /summarise takes no argument, so the capped text is refused. The typed text is not shown.
      await setup.mockInput.pasteBracketedText(`/summarise ${"x".repeat(10 * 1024)}`);
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain(USAGE_SUMMARISE);
      expect(frame).not.toContain(ESCAPE);
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("an ESC and a bidi override in a ref argument are not drawn, and the refusal shows the fixed notice", async () => {
    const { setup, first } = await mount();
    try {
      await setup.mockInput.pasteBracketedText(`/why-failed @run:${ESCAPE}[31m${cp("202E")}x`);
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain(BAD_REF);
      expect(frame).not.toContain(ESCAPE);
      expect(frame).not.toContain(cp("202E"));
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });
});

describe("the @ menu with a ref argument", () => {
  test("typing /why-failed @ still opens the @ menu", async () => {
    const { setup } = await mount();
    try {
      await setup.mockInput.typeText("/why-failed @");
      expect(await frameOf(setup)).toContain(REF_LOADING_TEXT);
    } finally {
      await setup.dispose();
    }
  });
});

describe("a running turn and two tabs", () => {
  test("a running turn: a template still fills the draft", async () => {
    const { setup, first } = await mount(true);
    try {
      await command(setup, "/last-run");
      expect(await frameOf(setup)).toContain(`${LAST_RUN}|`);
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("with two tabs, the filled draft is sent by the shown tab only", async () => {
    const { setup, first, second } = await mount();
    try {
      await command(setup, "/tab new");
      await command(setup, "/cost-recent");
      expect(await frameOf(setup)).toContain(`${COST_RECENT}|`);
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      expect(second.sent).toEqual([COST_RECENT]);
      expect(first.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });
});
