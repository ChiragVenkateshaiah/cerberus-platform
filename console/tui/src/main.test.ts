// The command line of the terminal client (card 21.20a; ADR 0050 Amendment 2 D13): one fixed usage line for a bad argument.
// The settings point at a token file that does not exist, so a valid argument reaches the token check and fails there.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_URL_TEXT } from "console-client-core";
import { TOKEN_MISSING_TEXT } from "./config";

const MAIN = join(import.meta.dir, "main.tsx");
const ARGS_LINE = "Usage: cerberus-tui [directory] [--server <URL>] [--last]\n";
const FOLDER_LINE = "The folder must exist.\n";
const CONFIG_LINE = "The terminal client cannot start. Check the server address and the token file.\n";
// A temp HOME, so no run reads the real ~/.cerberus. Port 9 is not used.
const HOME = mkdtempSync(join(tmpdir(), "cerberus-main-"));
const ENV = {
  PATH: process.env.PATH ?? "",
  HOME,
  CERBERUS_INV_URL: "http://127.0.0.1:9",
  CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file",
};
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

async function run(args: string[]): Promise<{ code: number; stderr: string }> {
  const proc = Bun.spawn([process.execPath, "--conditions=browser", MAIN, ...args], {
    env: ENV,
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
    env: ENV,
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  expect(await proc.exited).toBe(0);
  expect(stderr).toBe(ARGS_LINE);
});

// Discovery of the shared service (card 21.23f). A preload replaces fetch, so no request leaves the run.
// It prints each request. The token file check comes after discovery, so the run ends at the token line.
describe("discovery of a shared service", () => {
  async function runWithRecord(args: string[], env: Record<string, string>): Promise<string> {
    const home = mkdtempSync(join(HOME, "svc-"));
    const folder = join(home, ".cerberus");
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o700);
    // The pid of this test run: it is alive.
    writeFileSync(join(folder, "service.port"), `9 ${process.pid}\n`, { mode: 0o600 });
    const preload = join(home, "preload.ts");
    writeFileSync(
      preload,
      `globalThis.fetch = (async (url: string, init: RequestInit) => {
        const token = require("node:fs").existsSync(process.env.HOME + "/.cerberus/console.token");
        process.stderr.write("FETCH " + url + " headers=" + JSON.stringify(init.headers ?? null) + " token=" + token + "\\n");
        return new Response("{}", { status: 500 });
      }) as unknown as typeof fetch;`,
    );
    const proc = Bun.spawn([process.execPath, "--conditions=browser", "--preload", preload, MAIN, ...args], {
      env: { PATH: process.env.PATH ?? "", HOME: home, ...env },
      stdout: "ignore",
      stderr: "pipe",
    });
    const stderr = await new Response(proc.stderr).text();
    expect(await proc.exited).toBe(1);
    return stderr;
  }

  test("with no flag and no variable, discovery asks health first, with no token", async () => {
    const stderr = await runWithRecord([], {});
    expect(stderr).toBe(`FETCH http://127.0.0.1:9/api/health headers=null token=false\n${TOKEN_MISSING_TEXT}\n`);
  });

  test("--server, the URL variable and the token file variable each skip discovery", async () => {
    const skipped: [string[], Record<string, string>][] = [
      [["--server", "http://127.0.0.1:9"], {}],
      [[], { CERBERUS_INV_URL: "http://127.0.0.1:9" }],
      [[], { CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-token-file" }],
    ];
    for (const [args, env] of skipped) {
      expect(await runWithRecord(args, env)).toBe(`${TOKEN_MISSING_TEXT}\n`);
    }
  }, 30_000);

  test("--server refuses every form that is not a literal loopback http URL", async () => {
    for (const url of [
      "http://localhost:9",
      "http://127.1:9",
      "http://user@127.0.0.1:9",
      "http://127.0.0.1:9/path",
      "http://127.0.0.1:9/?q=1",
      "https://127.0.0.1:9",
    ]) {
      expect(await runWithRecord(["--server", url], {})).toBe(`${BASE_URL_TEXT}\n`);
    }
  }, 30_000);
});
