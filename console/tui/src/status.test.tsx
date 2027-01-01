// The status line meters (ADR 0024 Amendment 1, test 16): a 12-digit count is masked as an account ID.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore } from "console-client-core";
import { Footer, GENERIC_SCOPE_TEXT, readScope, SCOPE_READ_TRIES } from "./status";

test("a status-line meter with a 12-digit count shows <ACCOUNT_ID>, not the digits", async () => {
  const store = createConsoleStore();
  const state = { ...store.state, context: { ...store.state.context, modelCalls: 123456789012 } };
  const setup = await testRender(() => <Footer state={state} />, { width: 200, height: 6 });
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("model calls <ACCOUNT_ID> of ");
    expect(frame).not.toContain("123456789012");
  } finally {
    await setup.dispose();
  }
});

/** The status line of a fresh state at one width, with the given server scope. */
async function statusLine(scope: string | undefined, width: number): Promise<string> {
  const store = createConsoleStore();
  const setup = await testRender(() => <Footer state={store.state} scope={scope} />, { width, height: 6 });
  try {
    await setup.renderOnce();
    return setup.captureCharFrame();
  } finally {
    await setup.dispose();
  }
}

test("the status line shows the generic scope, also on a narrow screen", async () => {
  for (const width of [40, 80, 200]) expect(await statusLine("generic", width)).toContain("scope: generic");
});

test("the status line shows no scope for cerberus or for an unknown scope", async () => {
  for (const scope of ["cerberus", undefined]) expect(await statusLine(scope, 200)).not.toContain("scope:");
});

test("readScope gives the scope of the policy", async () => {
  const api = { getPolicy: async () => ({ scope: "generic" }) } as unknown as Parameters<typeof readScope>[0];
  expect(await readScope(api)).toBe("generic");
  expect(GENERIC_SCOPE_TEXT).toBe("scope: generic");
});

test("a failed policy read is tried again, and a later success gives the scope", async () => {
  let calls = 0;
  const api = {
    getPolicy: async () => {
      calls += 1;
      if (calls === 1) throw new Error("no server yet");
      return { scope: "generic" };
    },
  } as unknown as Parameters<typeof readScope>[0];
  expect(await readScope(api, 1)).toBe("generic");
  expect(calls).toBe(2);
});

test("a policy read that always fails, async or sync, stops after the last try with no scope", async () => {
  let calls = 0;
  const rejected = {
    getPolicy: () => {
      calls += 1;
      return Promise.reject(new Error("no server"));
    },
  };
  const thrown = {
    getPolicy: () => {
      calls += 1;
      throw new Error("no server");
    },
  };
  for (const api of [rejected, thrown]) {
    calls = 0;
    expect(await readScope(api, 1)).toBeUndefined();
    expect(calls).toBe(SCOPE_READ_TRIES);
  }
});
