// `cerberus-run --version` (21.21 S2): one line, exit 0, and no network, token or stdin read. The fakes
// are the injectable io of runCli, the same as run-cli.test.ts uses; fetch is replaced by a counter.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { VERSION_LINE } from "../version-line";
import { type CliIo, RunControl, runCli } from "./run-cli";

const realFetch = globalThis.fetch;
let fetchCalls = 0;

beforeEach(() => {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("no network in this test");
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A fake io that counts each read it would make. The token path points at a file that does not exist. */
function fakeIo() {
  const out: string[] = [];
  const err: string[] = [];
  const codes: number[] = [];
  const reads = { stdin: 0, timers: 0 };
  const io: CliIo = {
    env: {
      CERBERUS_INV_URL: "http://127.0.0.1:9",
      CERBERUS_INV_TOKEN_FILE: "/nonexistent/cerberus-version-test/console.token",
    },
    home: "/nonexistent/cerberus-version-test",
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => {
      reads.stdin += 1;
      return new Uint8Array();
    },
    exit: (code) => codes.push(code),
    setTimer: () => {
      reads.timers += 1;
      return 0;
    },
    clearTimer: () => {},
  };
  return { io, out, err, codes, reads };
}

test("--version prints the one line and exits 0", async () => {
  const { io, out, err, codes } = fakeIo();
  const code = await runCli(["--version"], io, new RunControl());
  expect(code).toBe(0);
  expect(codes).toEqual([0]);
  expect(out).toEqual([`${VERSION_LINE}\n`]);
  expect(err).toEqual([]);
  expect(VERSION_LINE).toMatch(/^cerberus \S+ \S+ \S+$/);
});

test("--version reads no token, no stdin, no timer and makes no request", async () => {
  const { io, reads } = fakeIo();
  await runCli(["--version"], io, new RunControl());
  expect(reads).toEqual({ stdin: 0, timers: 0 });
  expect(fetchCalls).toBe(0);
});

test("--version with --json still prints only the version line", async () => {
  const { io, out, codes } = fakeIo();
  await runCli(["--json", "--version"], io, new RunControl());
  expect(codes).toEqual([0]);
  expect(out).toEqual([`${VERSION_LINE}\n`]);
  expect(fetchCalls).toBe(0);
});

test("a --version after another flag still prints the version and reads nothing", async () => {
  // "--version" is here the value of "--session". wantsVersion checks the flags before "--" only.
  const { io, out, codes, reads } = fakeIo();
  await runCli(["--session", "--version"], io, new RunControl());
  expect(codes).toEqual([0]);
  expect(out).toEqual([`${VERSION_LINE}\n`]);
  expect(reads).toEqual({ stdin: 0, timers: 0 });
  expect(fetchCalls).toBe(0);
});

test("extra arguments after --version are ignored", async () => {
  const { io, out, codes, reads } = fakeIo();
  await runCli(["--version", "extra"], io, new RunControl());
  expect(codes).toEqual([0]);
  expect(out).toEqual([`${VERSION_LINE}\n`]);
  expect(reads).toEqual({ stdin: 0, timers: 0 });
  expect(fetchCalls).toBe(0);
});

test("--version after -- is a question, not the option", async () => {
  const { io, out, codes } = fakeIo();
  await runCli(["--", "--version"], io, new RunControl());
  // The question is not an option. The token file is missing here, so the run ends with a stop code, not 0.
  expect(out).not.toEqual([`${VERSION_LINE}\n`]);
  expect(codes.length).toBe(1);
  expect(codes[0]).not.toBe(0);
});
