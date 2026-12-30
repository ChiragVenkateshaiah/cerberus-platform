// ADR 0040: a static scan of src/. It keeps raw text tags out of screens and bans unsafe APIs.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = import.meta.dir;

// Tags that draw raw text or markup. Only safe.tsx may use them.
const TEXT_TAGS = [
  "text",
  "span",
  "a",
  "markdown",
  "code",
  "diff",
  "textarea",
  "select",
  "ascii_font",
  "input",
  "tab_select",
  "line_number",
];
// The lookahead stops `<textFoo` or `<text-x` from matching `<text`.
const TAG_RULES = TEXT_TAGS.map((tag) => ({ rule: `<${tag}`, re: new RegExp(`<${tag}(?![\\w.-])`) }));
// A title or bottomTitle is allowed only as a plain string literal.
const TITLE_RULE = /\b(?:bottomTitle|title)=(?!"[^"{}]*"|'[^'{}]*'|\{"[^"{}]*"\}|\{'[^'{}]*'\})/;
const GLOBAL_RULES: { rule: string; re: RegExp }[] = [
  { rule: "setTerminalTitle", re: /setTerminalTitle/ },
  { rule: "copyToClipboard", re: /copyToClipboard/ },
  // "console.token" is the token file name (ADR 0039 D3) and "console.json" the settings file (card 21.20e): names, not calls.
  { rule: "console.", re: /\bconsole\.(?!token\b|json\b)/ },
  { rule: "non-ASCII byte", re: /[^\x00-\x7f]/ },
  { rule: "TextRenderable", re: /\bTextRenderable\b/ },
  // An OSC 52 clipboard write, as an escape string in a source file (ADR 0041 D5): the terminal never writes the clipboard.
  { rule: "OSC 52 sequence", re: /\\x1b\]52|\\u001b\]52|\\e\]52/ },
  { rule: "clipboard API", re: /navigator\.clipboard|clipboard\.writeText/ },
];
// Only the --version line in main.tsx may write to stdout: it prints before the renderer starts (21.21 S2).
const STDOUT_RULE = { rule: "process.stdout.write", re: /process\.stdout\.write\b/ };
// The one allowed statement, exactly as written in main.tsx. A comment or a longer line does not match.
const VERSION_STATEMENT = /^\s*process\.stdout\.write\(`\$\{VERSION_LINE\}\\n`\);$/;
// Only main.tsx and crash.ts may write to stderr: the fixed config line and the crash line.
const STDERR_RULE = { rule: "process.stderr.write", re: /process\.stderr\.write\b/ };
const STDERR_FILES = ["main.tsx", "crash.ts"];

/**
 * Check one file. `name` is its path relative to src/. Returns one "name:line rule" entry per hit.
 * The caller reads the file as latin1, so each byte is one char and non-ASCII bytes are caught.
 */
export function scanSource(name: string, text: string): string[] {
  const isSafe = name === "safe.tsx" || name.endsWith("/safe.tsx");
  const isTsx = name.endsWith(".tsx");
  const stderrAllowed = STDERR_FILES.includes(name);
  const hits: string[] = [];
  text.split("\n").forEach((line, i) => {
    const where = `${name}:${i + 1}`;
    for (const { rule, re } of GLOBAL_RULES) {
      if (re.test(line)) hits.push(`${where} ${rule}`);
    }
    if (!stderrAllowed && STDERR_RULE.re.test(line)) hits.push(`${where} ${STDERR_RULE.rule}`);
    const versionLine = name === "main.tsx" && VERSION_STATEMENT.test(line);
    if (!versionLine && STDOUT_RULE.re.test(line)) hits.push(`${where} ${STDOUT_RULE.rule}`);
    if (isTsx && !isSafe) {
      for (const { rule, re } of TAG_RULES) {
        if (re.test(line)) hits.push(`${where} ${rule}`);
      }
      if (TITLE_RULE.test(line)) hits.push(`${where} non-literal title= or bottomTitle=`);
    }
  });
  return hits;
}

/** Every non-test .ts, .tsx, .js or .jsx file under dir, at any depth. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test("every source file under src/ passes the scan", () => {
  const files = sourceFiles(SRC);
  expect(files.map((f) => relative(SRC, f))).toContain("safe.tsx");
  const hits = files.flatMap((f) =>
    scanSource(relative(SRC, f), readFileSync(f, "latin1")),
  );
  expect(hits).toEqual([]);
});

test("the scan catches each banned pattern in a bad sample", () => {
  const bad: [string, string, string][] = [
    ["screen.tsx", `return <text fg="#fff">hi</text>;`, "<text"],
    ["screen.tsx", `return <span>hi</span>;`, "<span"],
    ["screen.tsx", `return <a href="x">hi</a>;`, "<a"],
    ["screen.tsx", `return <a>hi</a>;`, "<a"],
    ["screen.tsx", `return <markdown content={x} />;`, "<markdown"],
    ["screen.tsx", `return <code content={x} />;`, "<code"],
    ["screen.tsx", `return <diff old={x} />;`, "<diff"],
    ["screen.tsx", `return <textarea />;`, "<textarea"],
    ["screen.tsx", `return <select options={x} />;`, "<select"],
    ["screen.tsx", `return <ascii_font text={x} />;`, "<ascii_font"],
    ["screen.tsx", `return <box title={name()} />;`, "non-literal title="],
    ["screen.tsx", `setTerminalTitle("x");`, "setTerminalTitle"],
    ["config.ts", `copyToClipboard(token);`, "copyToClipboard"],
    ["session.ts", `console.log("x");`, "console."],
    ["session.ts", `const label = "caf\u00E9";`, "non-ASCII byte"],
    ["safe.tsx", `const x = "\u202E";`, "non-ASCII byte"],
    ["safe.tsx", `setTerminalTitle("x");`, "setTerminalTitle"],
    ["screen.tsx", `return <input value={x} />;`, "<input"],
    ["screen.tsx", `return <tab_select options={x} />;`, "<tab_select"],
    ["screen.tsx", `return <line_number />;`, "<line_number"],
    ["screen.tsx", `return <box bottomTitle={name()} />;`, "non-literal title="],
    ["screen.tsx", `return <box bottomTitle={"a" + b} />;`, "non-literal title="],
    ["screen.tsx", `return <box title={name()} />;`, "non-literal title="],
    ["session.ts", `const view = new TextRenderable(ctx, {});`, "TextRenderable"],
    ["safe.tsx", `const view = new TextRenderable(ctx, {});`, "TextRenderable"],
    ["session.ts", `process.stdout.write("x");`, "process.stdout.write"],
    ["main.tsx", `process.stdout.write("x");`, "process.stdout.write"],
    ["main.tsx", `process.stdout.write(token); // VERSION_LINE`, "process.stdout.write"],
    ["safe.tsx", `process.stdout.write("x");`, "process.stdout.write"],
    ["app.tsx", `process.stderr.write("x");`, "process.stderr.write"],
    ["session.ts", `process.stderr.write("x");`, "process.stderr.write"],
    ["timeline.tsx", `const seq = "\\x1b]52;c;QUJD";`, "OSC 52 sequence"],
    ["block-panel.tsx", `navigator.clipboard.writeText(text);`, "clipboard API"],
    ["safe.tsx", `process.stderr.write("x");`, "process.stderr.write"],
  ];
  for (const [name, text, rule] of bad) {
    const hits = scanSource(name, text);
    expect(hits.some((h) => h.includes(rule))).toBe(true);
  }
});

test("the scan allows safe.tsx to use text tags and ignores look-alike names", () => {
  const ok: [string, string][] = [
    ["safe.tsx", `return <text fg={c} wrapMode="word">{v}</text>;`],
    ["screen.tsx", `return <textFoo />;`],
    ["screen.tsx", `return <text-x />;`],
    ["screen.tsx", `return <abbr>hi</abbr>;`],
    ["screen.tsx", `return <box title="Status" />;`],
    ["screen.tsx", `return <box title={"Status"} />;`],
    ["screen.tsx", `const subtitle = pick(name);`],
    ["screen.ts", `const label = "console-client-core";`],
    ["screen.tsx", `return <box bottomTitle="Keys" title='Status' />;`],
    ["screen.tsx", `return <box bottomTitle={"Keys"} />;`],
    ["main.tsx", `process.stderr.write(CONFIG_LINE);`],
    ["main.tsx", "    process.stdout.write(`${VERSION_LINE}\\n`);"],
    ["crash.ts", `process.stderr.write(CRASH_LINE);`],
  ];
  for (const [name, text] of ok) {
    expect(scanSource(name, text)).toEqual([]);
  }
});

test("the sidebar and the status line files are in the scan, and use SafeText for their text (ADR 0050 D2, row 66)", () => {
  const files = sourceFiles(SRC).map((f) => relative(SRC, f));
  expect(files).toContain("sidebar.tsx");
  expect(files).toContain("status.tsx");
  for (const name of ["sidebar.tsx", "status.tsx"]) {
    const text = readFileSync(join(SRC, name), "latin1");
    expect(text).toContain("SafeText");
    expect(scanSource(name, text)).toEqual([]);
  }
});

test("the start screen and the help overlay are in the scan, and use SafeText for their text (ADR 0050 D4 and D5)", () => {
  const files = sourceFiles(SRC).map((f) => relative(SRC, f));
  for (const name of ["start-screen.tsx", "help-overlay.tsx"]) {
    expect(files).toContain(name);
    const text = readFileSync(join(SRC, name), "latin1");
    expect(text).toContain("SafeText");
    expect(scanSource(name, text)).toEqual([]);
  }
});
