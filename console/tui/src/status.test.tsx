// The status line meters (ADR 0024 Amendment 1, test 16): a 12-digit count is masked as an account ID.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore } from "console-client-core";
import { Footer } from "./status";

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
