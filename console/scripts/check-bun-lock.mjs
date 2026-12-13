// ADR 0040 D5: every package in bun.lock comes from the npm registry, with an
// integrity hash. Ported from console/app/scripts/check-lockfile.mjs (ADR 0037 D3).
// A default-registry entry in bun.lock has an EMPTY registry field, not the URL,
// so the check accepts "" or the URL. Workspace links (`name@workspace:...`) are local.
// Usage: bun scripts/check-bun-lock.mjs [path/to/bun.lock]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REGISTRY = "https://registry.npmjs.org/";

/** bun.lock is JSONC: it allows trailing commas. Remove them, then parse. */
export function parseBunLock(text) {
  return JSON.parse(text.replace(/,(\s*[}\]])/g, "$1"));
}

/** Return [{name, problem}] for each package entry that breaks the rules. */
export function badEntries(lock) {
  const bad = [];
  for (const [name, entry] of Object.entries(lock.packages ?? {})) {
    const ident = String(entry[0] ?? "");
    if (ident.includes("@workspace:")) continue;
    const registry = entry[1];
    const integrity = entry[3];
    if (registry !== "" && registry !== REGISTRY) {
      bad.push({ name, problem: `registry is ${JSON.stringify(registry)}` });
    } else if (typeof integrity !== "string" || !/^sha(256|512|1)-/.test(integrity)) {
      bad.push({ name, problem: "no integrity hash" });
    }
  }
  return bad;
}

/** Return the names of registry config files that set a registry other than the default. */
export function badRegistryConfig(files) {
  const bad = [];
  for (const [file, text] of Object.entries(files)) {
    for (const line of text.split("\n")) {
      const m = /^\s*registry\s*=\s*["']?([^"'\s]*)/.exec(line);
      if (m && m[1] !== "" && m[1] !== REGISTRY) bad.push(`${file}: ${m[1]}`);
    }
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? "bun.lock";
  const lock = parseBunLock(readFileSync(file, "utf8"));
  const npmCount = Object.values(lock.packages ?? {}).filter((e) => !String(e[0]).includes("@workspace:")).length;
  const bad = badEntries(lock);
  for (const b of bad) console.error(`not from ${REGISTRY}: ${b.name} (${b.problem})`);
  const dir = dirname(file);
  const configs = {};
  for (const name of ["bunfig.toml", ".npmrc"]) {
    const path = join(dir, name);
    if (existsSync(path)) configs[path] = readFileSync(path, "utf8");
  }
  const badConfig = badRegistryConfig(configs);
  for (const b of badConfig) console.error(`registry set in config: ${b}`);
  const failed = bad.length + badConfig.length > 0 || npmCount === 0;
  console.log(failed ? `lockfile check FAILED (${bad.length + badConfig.length})` : `lockfile ok (${npmCount} registry packages)`);
  process.exit(failed ? 1 : 0);
}
