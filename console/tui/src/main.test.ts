// The command line of the terminal client (card 21.20a; ADR 0050 Amendment 2 D13): one fixed usage line for a bad argument.
// The settings point at a token file that does not exist, so a valid argument reaches the token check and fails there.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { BASE_URL_TEXT } from "console-client-core";
import { TOKEN_MISSING_TEXT } from "./config";

const MAIN = join(import.meta.dir, "main.tsx");
const ARGS_LINE = "Usage: cerberus-tui [directory] [--server <URL>] [--last]\n";
const FOLDER_LINE = "The folder must exist.\n";
const CONFIG_LINE = "The terminal client cannot start. Check the server address and the token file.\n";

async function run(args: string[]): Promise<{ code: number; stderr: string }> {
  const proc = Bun.spawn([process.execPath, "--conditions=browser", MAIN, ...args], {
    env: { PATH: process.env.PATH ?? "", CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  return { code: await proc.exited, stderr };
}

test("an unknown argument prints the fixed line, exits 1, and does not echo the argument", async () => {
  const { code, stderr } = await run(["--bogus-option-text"]);
  expect(code).toBe(1);
  expect(stderr).toBe(ARGS_LINE);
  expect(stderr).not.toContain("bogus");
});

test("two folders, or an unknown option with --last, print the usage line", async () => {
  for (const args of [["/a", "/b"], ["--last", "--bogus"]]) {
    const { code, stderr } = await run(args);
    expect(code).toBe(1);
    expect(stderr).toBe(ARGS_LINE);
  }
});

test("a folder that does not exist prints the folder line, and the argument is not echoed", async () => {
  const { code, stderr } = await run(["--last", "/nonexistent-s4b-folder-canary"]);
  expect(code).toBe(1);
  expect(stderr).toBe(FOLDER_LINE);
  expect(stderr).not.toContain("canary");
});

test("a bad --server URL prints the URL line before the token is read", async () => {
  // The token file does not exist. A token check first would print the token line instead.
  const { code, stderr } = await run(["--server", "http://localhost:9"]);
  expect(code).toBe(1);
  expect(stderr).toBe(`${BASE_URL_TEXT}\n`);
});

test("--last with no token file prints the start line for the missing token, with the make serve hint", async () => {
  const { code, stderr } = await run(["--last"]);
  expect(code).toBe(1);
  expect(stderr).toBe(`${TOKEN_MISSING_TEXT}\n`);
  expect(stderr).not.toBe(CONFIG_LINE);
});

test("-h prints the usage line on stderr and exits 0, with no token read", async () => {
  const proc = Bun.spawn([process.execPath, "--conditions=browser", MAIN, "-h"], {
    env: { PATH: process.env.PATH ?? "", CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  expect(await proc.exited).toBe(0);
  expect(stderr).toBe(ARGS_LINE);
});
