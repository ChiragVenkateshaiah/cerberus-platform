// ADR 0040 D5: every package in bun.lock comes from the npm registry, with an
// integrity hash. Ported from the retired React app's lockfile check (ADR 0037 D3).
// A default-registry entry in bun.lock has an EMPTY registry field, not the URL,
// so the check accepts "" or the URL. Workspace links (`name@workspace:...`) are local.
// Needs Bun (Bun.TOML).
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
    // A workspace link is a one-element entry; anything longer is checked like a package.
    if (entry.length === 1 && ident.includes("@workspace:")) continue;
    const registry = entry[1];
    const integrity = entry[3];
    if (registry !== "" && registry !== REGISTRY) {
      bad.push({ name, problem: `registry is ${JSON.stringify(registry)}` });
    } else if (typeof integrity !== "string" || !/^sha(256|512|1)-[A-Za-z0-9+/]{27,}={0,2}$/.test(integrity)) {
      bad.push({ name, problem: "no integrity hash" });
    }
  }
  return bad;
}

/** Registry values set by bunfig.toml: install.registry and each install.scopes entry. */
function bunfigRegistries(text) {
  const config = Bun.TOML.parse(text);
  const install = config.install ?? {};
  const values = Object.values(install.scopes ?? {});
  // A top-level `registry` is not a documented key; it is refused too.
  for (const v of [config.registry, install.registry]) if (v !== undefined) values.push(v);
  return values.map((v) => (typeof v === "string" ? v : String(v?.url ?? JSON.stringify(v))));
}

/** Registry values set by .npmrc: `registry=` and `@scope:registry=`. */
function npmrcRegistries(text) {
  const lines = text.matchAll(/^\s*(?:@[^:=\s]+:)?registry\s*=\s*["']?([^"'\s]*)/gm);
  return [...lines].map((m) => m[1]).filter((v) => v !== "");
}

/** Return "file: value" for each config setting of a registry other than the default. */
export function badRegistryConfig(files) {
  const bad = [];
  for (const [file, text] of Object.entries(files)) {
    const read = file.endsWith(".toml") ? bunfigRegistries : npmrcRegistries;
    for (const value of read(text)) if (value !== REGISTRY) bad.push(`${file}: ${value}`);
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
