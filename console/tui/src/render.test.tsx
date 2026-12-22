// ADR 0040 D4: the OpenTUI test renderer runs under bun test (21.15 PR2 smoke test).
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";

test("the test renderer draws one line of text into the captured frame", async () => {
  const setup = await testRender(() => <text>cerberus smoke line</text>, { width: 40, height: 5 });
  try {
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("cerberus smoke line");
  } finally {
    await setup.dispose();
  }
});
