// Bundle-size budget (ADR 0037, Well-Architected Performance). The initial load is the
// JS and CSS files that dist/index.html references. The budget is gzip bytes.
// Override for a test with BUNDLE_BUDGET_BYTES.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

export const BUDGET_BYTES = 300 * 1024;

export function initialAssets(html) {
  const refs = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  return [...new Set(refs)];
}

const dist = path.resolve(import.meta.dirname, "..", "dist");
const budget = Number(process.env.BUNDLE_BUDGET_BYTES ?? BUDGET_BYTES);
const assets = initialAssets(readFileSync(path.join(dist, "index.html"), "utf8"));
if (assets.length === 0) {
  console.error("bundle budget: no initial assets found in dist/index.html");
  process.exit(1);
}
let total = 0;
for (const a of assets) {
  const size = gzipSync(readFileSync(path.join(dist, a))).length;
  total += size;
  console.log(`  ${a}  ${(size / 1024).toFixed(1)} KB gzip`);
}
console.log(`initial gzip total ${(total / 1024).toFixed(1)} KB, budget ${(budget / 1024).toFixed(0)} KB`);
if (total > budget) {
  console.error("bundle budget EXCEEDED");
  process.exit(1);
}
