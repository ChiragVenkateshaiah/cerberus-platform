// ADR 0037 Decision 4: a scan of console/app/src for banned HTML-injection and
// code-execution APIs. It scans source only: react-dom itself contains innerHTML.
// The scanner is a plain function so a unit test can feed it a hostile sample.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BANNED = [
  ["dangerouslySetInnerHTML", /dangerouslySetInnerHTML/],
  ["innerHTML", /innerHTML/],
  ["outerHTML", /outerHTML/],
  ["insertAdjacentHTML", /insertAdjacentHTML/],
  ["document.write", /document\s*\.\s*write/],
  ["eval(", /\beval\s*\(/],
  ["new Function", /\bnew\s+Function\b/],
];

/** Return [{line, name}] for each banned pattern found in text. */
export function scanText(text) {
  const found = [];
  text.split("\n").forEach((lineText, i) => {
    for (const [name, re] of BANNED) {
      if (re.test(lineText)) found.push({ line: i + 1, name });
    }
  });
  return found;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

/** Scan every file under srcDir. Return [{file, line, name}]. */
export function scanDir(srcDir) {
  const out = [];
  for (const file of walk(srcDir)) {
    for (const hit of scanText(readFileSync(file, "utf8"))) out.push({ file, ...hit });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const srcDir = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
  const hits = scanDir(srcDir);
  for (const h of hits) console.error(`banned API ${h.name}: ${h.file}:${h.line}`);
  console.log(hits.length ? `source scan FAILED (${hits.length})` : "source scan ok");
  process.exit(hits.length ? 1 : 0);
}
