// ADR 0037 Decision 3: every `resolved` URL in package-lock.json must start with
// the npm registry. Usage: node scripts/check-lockfile.mjs [path/to/package-lock.json]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const REGISTRY = "https://registry.npmjs.org/";

/** Return [{name, resolved}] for each package whose resolved URL is not on the registry. */
export function badResolved(lock) {
  const bad = [];
  for (const [name, pkg] of Object.entries(lock.packages ?? {})) {
    if (pkg.resolved !== undefined && !String(pkg.resolved).startsWith(REGISTRY)) {
      bad.push({ name, resolved: pkg.resolved });
    }
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? "package-lock.json";
  const lock = JSON.parse(readFileSync(file, "utf8"));
  const count = Object.values(lock.packages ?? {}).filter((p) => p.resolved !== undefined).length;
  const bad = badResolved(lock);
  for (const b of bad) console.error(`not from ${REGISTRY}: ${b.name} -> ${b.resolved}`);
  console.log(bad.length ? `lockfile check FAILED (${bad.length})` : `lockfile ok (${count} resolved URLs)`);
  process.exit(bad.length || count === 0 ? 1 : 0);
}
