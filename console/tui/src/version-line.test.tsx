// The version in the terminal client (21.21 S2): the footer shows the constants from width 120, drops the
// line below it, and `--version` prints one line. The constants are read from version.gen.ts, not typed here.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { testRender } from "@opentui/solid";
import { CERBERUS_CODENAME, CERBERUS_STABILITY, CERBERUS_VERSION, createConsoleStore, FOOTER_VERSION, VERSION_LINE } from "console-client-core";
import { Footer, VERSION_COLUMNS } from "./status";

const MAIN = join(import.meta.dir, "main.tsx");

test("the footer text is the version, codename and stability from the constants", () => {
  expect(FOOTER_VERSION).toBe(`Cerberus ${CERBERUS_VERSION} ${CERBERUS_CODENAME} (${CERBERUS_STABILITY})`);
  expect(VERSION_LINE).toBe(`cerberus ${CERBERUS_VERSION} ${CERBERUS_CODENAME} ${CERBERUS_STABILITY}`);
});

test("at the wide width the footer shows the version line above the status line", async () => {
  const store = createConsoleStore();
  const setup = await testRender(() => <Footer state={store.state} />, { width: VERSION_COLUMNS, height: 6 });
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain(FOOTER_VERSION);
    expect(frame).toContain("status: ");
  } finally {
    await setup.dispose();
  }
});

test("below the wide width the version line is dropped and the other footer lines stay whole", async () => {
  const store = createConsoleStore();
  const setup = await testRender(() => <Footer state={store.state} />, { width: 80, height: 6 });
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).not.toContain("Cerberus ");
    expect(frame).toContain("status: ");
    expect(frame).toContain("error: none");
  } finally {
    await setup.dispose();
  }
});

test("--version prints the one line, exits 0, and reads no settings or token", async () => {
  const proc = Bun.spawn([process.execPath, "--conditions=browser", MAIN, "--version"], {
    env: { PATH: process.env.PATH ?? "", CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  expect(await proc.exited).toBe(0);
  expect(stdout).toBe(`${VERSION_LINE}\n`);
  expect(stderr).toBe("");
});

test("-V prints the same line", async () => {
  const proc = Bun.spawn([process.execPath, "--conditions=browser", MAIN, "-V"], {
    env: { PATH: process.env.PATH ?? "", CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  expect(stdout).toBe(`${VERSION_LINE}\n`);
});
