#!/usr/bin/env bun
// The entry of the headless run client (step 21.20q, slice 1). It holds only the process wiring: the
// logic is in src/cli/run-cli.ts. Usage: make run Q="..." (see the Makefile), or, in console/client-core,
//   bun --conditions=browser bin/cerberus-run.ts -- "<question>"
// It talks to the local console server only (CERBERUS_INV_URL, CERBERUS_INV_TOKEN_FILE).
import { homedir } from "node:os";
import { runCli } from "../src/cli/run-cli";

/** Read up to `max` bytes of standard input. The rest is not read. */
async function readStdin(max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    chunks.push(bytes);
    total += bytes.byteLength;
    if (total > max) break;
  }
  return Buffer.concat(chunks).subarray(0, max);
}

await runCli(process.argv.slice(2), {
  env: process.env,
  home: homedir(),
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  readStdin,
  exit: (code) => {
    process.exit(code);
  },
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
});
