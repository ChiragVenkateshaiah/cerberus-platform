// The headless run client (step 21.20q, slice 3) against the REAL local console server: serve.py with
// --investigator, the fake model, a free port and a throwaway HOME. It runs by hand (make run-e2e) and
// in CI (job web-e2e, console-bun.yml). It is skipped with a message when ../../.venv-app is missing.
// The server is killed and the HOME folder removed in finally.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunControl, runCli } from "../src/cli/run-cli";

const REPO = join(import.meta.dir, "..", "..", "..");
const PYTHON = join(REPO, ".venv-app", "bin", "python");
const SERVE = join(REPO, "console", "web", "e2e", "serve.py");
const CLIENT = join(import.meta.dir, "..");
const JSON_KEYS = ["session", "turn", "status", "stop_reason", "answer", "tool_calls", "model_calls", "cost", "error_code", "truncated"];
const SESSION = /^[0-9a-f]{32}$/;

/** A free loopback port. The port is free when this returns; the server takes it a moment later. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/** Wait until /api/health answers 200, for at most 60 s. */
async function waitForHealth(base: string): Promise<void> {
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.status === 200) return;
    } catch {
      // The server is not up yet.
    }
    if (Date.now() > until) throw new Error("the server did not answer /api/health in 60 s");
    await Bun.sleep(100);
  }
}

const skipped = !existsSync(PYTHON);
if (skipped) {
  test.skip("headless run e2e: skipped, .venv-app is missing (run make app-investigator once to create it)", () => {});
} else {
  const home = mkdtempSync(join(tmpdir(), "client-core-run-e2e-"));
  let server: ReturnType<typeof Bun.spawn> | undefined;

  afterAll(() => {
    server?.kill();
    rmSync(home, { recursive: true, force: true });
  });

  test("the run client asks the real fake-model server: answer, --session, --json, stdin and the child entry", async () => {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    // A throwaway HOME: the server writes its token and sessions under it, never under the real home.
    server = Bun.spawn([PYTHON, SERVE, String(port), "--investigator"], {
      cwd: join(REPO, "console", "web"),
      env: { HOME: home, PATH: process.env.PATH ?? "" },
      stdout: "ignore",
      stderr: "ignore",
    });
    await waitForHealth(base);
    const token = readFileSync(join(home, ".cerberus", "console.token"), "utf8").trim();
    const seen: string[] = [];

    async function ask(argv: string[], stdin?: Uint8Array): Promise<{ code: number; out: string; err: string }> {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(
        argv,
        {
          env: { CERBERUS_INV_URL: base },
          home,
          stdout: (text) => {
            out.push(text);
          },
          stderr: (text) => {
            err.push(text);
          },
          readStdin: async (max) => (stdin ?? new Uint8Array()).subarray(0, max),
          exit: () => {},
          setTimer: (run, ms) => setTimeout(run, ms),
          clearTimer: (handle) => {
            clearTimeout(handle as ReturnType<typeof setTimeout>);
          },
        },
        new RunControl(),
      );
      const result = { code, out: out.join(""), err: err.join("") };
      seen.push(result.out, result.err);
      return result;
    }

    // A plain answer: exit 0, a non-empty answer line, no stderr.
    const plain = await ask(["--", "What does the fake model say?"]);
    expect(plain.code).toBe(0);
    expect(plain.out.trim().length).toBeGreaterThan(0);
    expect(plain.err).toBe("");

    // --json: one line, the exact key set, the session id is 32 hex characters, cost is none.
    const first = await ask(["--json", "--", "A second question"]);
    expect(first.code).toBe(0);
    expect(first.out.split("\n")).toHaveLength(2);
    const object = JSON.parse(first.out);
    expect(Object.keys(object)).toEqual(JSON_KEYS);
    expect(object.status).toBe("ok");
    expect(object.answer.length).toBeGreaterThan(0);
    expect(object.cost).toBe("none");
    expect(SESSION.test(object.session)).toBe(true);

    // --session with the same id: the turn goes to the same session.
    const again = await ask(["--session", object.session, "--json", "--", "A third question"]);
    expect(again.err).toBe("");
    expect(again.code).toBe(0);
    expect(JSON.parse(again.out).session).toBe(object.session);

    // Stdin: one trailing newline is stripped; the answer is non-empty.
    const piped = await ask(["-"], new TextEncoder().encode("Question from stdin\n"));
    expect(piped.code).toBe(0);
    expect(piped.out.trim().length).toBeGreaterThan(0);

    // The entry as a child process, with the same server and the throwaway HOME.
    const child = Bun.spawn([process.execPath, "--conditions=browser", "bin/cerberus-run.ts", "--json", "--", "Child question"], {
      cwd: CLIENT,
      env: { HOME: home, PATH: process.env.PATH ?? "", CERBERUS_INV_URL: base },
      stdout: "pipe",
      stderr: "pipe",
    });
    const childOut = await new Response(child.stdout).text();
    const childErr = await new Response(child.stderr).text();
    seen.push(childOut, childErr);
    expect(await child.exited).toBe(0);
    expect(JSON.parse(childOut).status).toBe("ok");

    // The token is in no output.
    for (const text of seen) expect(text).not.toContain(token);
  }, 180_000);
}
