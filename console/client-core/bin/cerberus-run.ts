#!/usr/bin/env bun
// The entry of the headless run client (step 21.20q). It holds only the process wiring: the logic
// is in src/cli/run-cli.ts. Usage: make run Q="..." (see the Makefile), or, in console/client-core,
//   bun --conditions=browser bin/cerberus-run.ts -- "<question>"
// It talks to the local console server only (CERBERUS_INV_URL, CERBERUS_INV_TOKEN_FILE). It reads
// no other environment value, and it writes only to the terminal.
import { homedir } from "node:os";
import { RunControl, runCli } from "../src/cli/run-cli";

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

const control = new RunControl();
// The first SIGINT or SIGTERM cancels the turn (best effort, 3 s cap) and exits 1. A second one exits at once.
const onSignal = (): void => {
  if (control.press() === "again") process.exit(1);
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);

await runCli(
  process.argv.slice(2),
  {
    env: {
      CERBERUS_INV_URL: process.env.CERBERUS_INV_URL,
      CERBERUS_INV_TOKEN_FILE: process.env.CERBERUS_INV_TOKEN_FILE,
    },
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
  },
  control,
);
