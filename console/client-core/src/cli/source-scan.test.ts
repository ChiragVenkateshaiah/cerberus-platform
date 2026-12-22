// A static scan of the headless run client (21.20q, slices 2 and 3): the CLI files, the entry and the
// token reader. The run may not start a process, write a file, read another environment value, or
// log the token. The pattern is console/tui/src/source-scan.test.ts.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CLIENT = join(import.meta.dir, "..", "..");
const CLI_DIR = import.meta.dir;

// Only these names may follow process.env: the server URL, the token file path, and HOME.
const ENV_OK = /process\.env(?!\.(?:CERBERUS_INV_URL|CERBERUS_INV_TOKEN_FILE|HOME)\b)/;
// process.argv is read once, in the entry's parse step (the runCli call in bin/cerberus-run.ts).
const ARGV_ENTRY = /^\s*process\.argv\.slice\(2\),$/;
const GLOBAL_RULES: { rule: string; re: RegExp }[] = [
  { rule: "child_process", re: /child_process/ },
  { rule: "Bun.spawn", re: /\bBun\.spawn\b/ },
  { rule: "Bun.$", re: /\bBun\.\$/ },
  { rule: "file write", re: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\b/ },
  { rule: "process.env", re: ENV_OK },
  { rule: "console.", re: /\bconsole\.(?:log|error|warn|info|debug|trace)\b/ },
  // A write call that also names the token: the token must never reach a stream or a log.
  { rule: "token in a write", re: /\b(?:stdout|stderr|log|write)\b[^;]*\btoken\b/i },
];
// Only the entry may write to the terminal: its stdout and stderr closures.
const WRITE_RULE = { rule: "process.stdout or process.stderr write", re: /process\.(?:stdout|stderr)\.write\b/ };
const WRITE_FILES = ["bin/cerberus-run.ts"];

/**
 * Check one file. `name` is its path from the client root (console/client-core), for example
 * "src/cli/run-cli.ts". Returns one "name:line rule" entry per hit.
 */
export function scanRunSource(name: string, text: string): string[] {
  const writesAllowed = WRITE_FILES.includes(name);
  const hits: string[] = [];
  text.split("\n").forEach((line, i) => {
    const where = `${name}:${i + 1}`;
    for (const { rule, re } of GLOBAL_RULES) {
      if (re.test(line)) hits.push(`${where} ${rule}`);
    }
    if (!writesAllowed && WRITE_RULE.re.test(line)) hits.push(`${where} ${WRITE_RULE.rule}`);
    if (/process\.argv/.test(line)) {
      const entry = name === "bin/cerberus-run.ts" && ARGV_ENTRY.test(line);
      if (!entry) hits.push(`${where} process.argv outside the entry parse step`);
    }
  });
  return hits;
}

/** The files the scan covers: src/cli (not the tests), the entry, and the token reader. */
function scannedFiles(): string[] {
  const cli = readdirSync(CLI_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => `src/cli/${f}`);
  return [...cli, "bin/cerberus-run.ts", "src/token-file.ts"];
}

test("every file in the headless run client passes the scan", () => {
  const files = scannedFiles();
  expect(files).toContain("src/cli/run-cli.ts");
  expect(files).toContain("bin/cerberus-run.ts");
  expect(files).toContain("src/token-file.ts");
  const hits = files.flatMap((f) => scanRunSource(f, readFileSync(join(CLIENT, f), "utf8")));
  expect(hits).toEqual([]);
});

test("the scan catches each banned pattern in a bad sample", () => {
  const bad: [string, string, string][] = [
    ["src/cli/run-cli.ts", `import { spawn } from "node:child_process";`, "child_process"],
    ["src/cli/run-cli.ts", `const p = Bun.spawn(["ls"]);`, "Bun.spawn"],
    ["src/cli/run-cli.ts", `await Bun.$\`ls\`;`, "Bun.$"],
    ["src/token-file.ts", `writeFileSync(path, token);`, "file write"],
    ["src/cli/run-cli.ts", `appendFile(path, text, () => {});`, "file write"],
    ["src/cli/run-cli.ts", `const s = createWriteStream(path);`, "file write"],
    ["src/cli/run-cli.ts", `const home = process.env.PATH;`, "process.env"],
    ["src/cli/run-cli.ts", `const all = process.env;`, "process.env"],
    ["bin/cerberus-run.ts", `const x = process.env.HOME_DIR;`, "process.env"],
    ["src/cli/run-cli.ts", `console.log("x");`, "console."],
    ["src/cli/run-cli.ts", `process.stdout.write("x");`, "process.stdout or process.stderr write"],
    ["src/cli/run-cli.ts", `io.stderr(\`token \${token}\`);`, "token in a write"],
    ["src/cli/run-cli.ts", `log(TOKEN);`, "token in a write"],
    ["src/cli/run-cli.ts", `const args = process.argv.slice(2);`, "process.argv outside"],
    ["bin/cerberus-run.ts", `const args = process.argv;`, "process.argv outside"],
  ];
  for (const [name, text, rule] of bad) {
    const hits = scanRunSource(name, text);
    expect(hits.some((h) => h.includes(rule))).toBe(true);
  }
});

test("the scan allows the allowed names and the one entry parse step", () => {
  const ok: [string, string][] = [
    ["src/cli/run-cli.ts", `const url = io.env.CERBERUS_INV_URL;`],
    ["bin/cerberus-run.ts", `  CERBERUS_INV_URL: process.env.CERBERUS_INV_URL,`],
    ["bin/cerberus-run.ts", `  CERBERUS_INV_TOKEN_FILE: process.env.CERBERUS_INV_TOKEN_FILE,`],
    ["bin/cerberus-run.ts", `  process.argv.slice(2),`],
    ["bin/cerberus-run.ts", `    process.stdout.write(text);`],
    ["src/cli/run-cli.ts", `const label = "the token file";`],
    ["src/cli/run-cli.ts", `io.stderr(\`tool \${clean(event.name)} ok\`);`],
  ];
  for (const [name, text] of ok) {
    expect(scanRunSource(name, text)).toEqual([]);
  }
});
