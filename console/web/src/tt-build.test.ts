import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAst } from "vite";

// ADR 0040 D6. Builds console/web into a temporary directory (outside the repo) and checks that
// every HTML string the bundle can pass to innerHTML is accepted by the shipped default policy.
// A string that starts with a tag and is not on the list fails the test.

const WEB = join(import.meta.dir, "..");
let out = "";

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "cerberus-web-tt-"));
  const env = { ...process.env, CONSOLE_WEB_PROBE: "" };
  const proc = Bun.spawn([process.execPath, "run", "build", "--outDir", out, "--emptyOutDir"], {
    cwd: WEB,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  if (code !== 0) throw new Error(`vite build failed (${code}): ${await new Response(proc.stderr).text()}`);
}, 60_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

// Loads the shipped dist/tt-allow.js with a fake trustedTypes and returns its createHTML.
function shippedCreateHTML(): (input: string) => string {
  let rules: { createHTML: (input: string) => string } | undefined;
  const g = globalThis as unknown as { trustedTypes?: unknown };
  g.trustedTypes = {
    createPolicy(_name: string, r: { createHTML: (input: string) => string }) {
      rules = r;
      return r;
    },
  };
  try {
    new Function(readFileSync(join(out, "tt-allow.js"), "utf8"))();
  } finally {
    delete g.trustedTypes;
  }
  if (!rules) throw new Error("tt-allow.js created no policy");
  return rules.createHTML;
}

// Every string literal in the bundle that starts like markup (a tag name after "<").
function markupStrings(node: unknown, found: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) markupStrings(item, found);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const n = node as Record<string, unknown>;
  let text: string | undefined;
  if (n.type === "Literal" && typeof n.value === "string") text = n.value;
  if (n.type === "TemplateLiteral" && Array.isArray(n.expressions) && n.expressions.length === 0) {
    const quasi = (n.quasis as { value: { cooked: string } }[])[0];
    text = quasi.value.cooked;
  }
  if (text !== undefined && /^<[a-zA-Z]/.test(text)) found.push(text);
  for (const [key, child] of Object.entries(n)) if (key !== "parent") markupStrings(child, found);
}

test("the build writes the default policy and loads it before the main module", () => {
  const html = readFileSync(join(out, "index.html"), "utf8");
  const policyAt = html.indexOf('src="/tt-allow.js"');
  const mainAt = html.indexOf('src="/assets/');
  expect(policyAt).toBeGreaterThan(-1);
  expect(mainAt).toBeGreaterThan(policyAt);
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
});

test("the build splits the three showcase screens into their own chunks, and the scan below reads every one", () => {
  const scanned = files(out).filter((f) => f.endsWith(".js") && !f.endsWith("tt-allow.js"));
  const names = scanned.map((f) => f.slice(out.length + 1));
  for (const screen of ["replay-screen", "runs-screen", "security-screen"]) {
    expect(names.some((n) => new RegExp(`^assets/${screen}-[\\w-]+\\.js$`).test(n))).toBe(true);
  }
  // index.html names only the entry script (and the policy script): a chunk is never a script tag.
  const html = readFileSync(join(out, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  expect(scripts.filter((s) => s !== "/tt-allow.js")).toHaveLength(1);
});

test("every markup string in the build output is accepted by the shipped policy", () => {
  const accepts = shippedCreateHTML();
  const found: string[] = [];
  for (const file of files(out).filter((f) => f.endsWith(".js") && !f.endsWith("tt-allow.js"))) {
    markupStrings(parseAst(readFileSync(file, "utf8")), found);
  }
  expect(found.length).toBeGreaterThan(0);
  // Text, not markup: the masking placeholder of client-core clean(). It never reaches innerHTML.
  // "<name>" is the argument hint of /model (client-core COMMAND_SPECS), shown as text through SafeText (card 21.20b).
  // "<id> [id]" is the argument hint of /compare, shown the same way (card 21.20j).
  const NOT_MARKUP = new Set(["<ACCOUNT_ID>", "<name>", "<id> [id]"]);
  const refused = found.filter((text) => {
    if (NOT_MARKUP.has(text)) return false;
    try {
      accepts(text);
      return false;
    } catch {
      return true;
    }
  });
  expect(refused).toEqual([]);
});
