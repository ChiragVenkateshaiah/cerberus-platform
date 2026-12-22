// ADR 0040 D5: a test fails on any dependency that is not an exact version.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXACT = /^\d+\.\d+\.\d+$/;
const SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
  "resolutions",
];

/**
 * Return [{section, name, version}] for each dependency that is not an exact version.
 * `workspace:*` is allowed only when the name is a workspace member (`members`).
 */
export function nonExact(manifest, members = new Set()) {
  const bad = [];
  for (const section of SECTIONS) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (version === "workspace:*" && members.has(name)) continue;
      if (!EXACT.test(version)) bad.push({ section, name, version });
    }
  }
  return bad;
}

/**
 * True when a bunfig.toml text sets any install option: the [install] table, a sub-table such as
 * [install.scopes], or a dotted key such as `install.registry = ...`.
 */
export function setsInstall(text) {
  return /^\s*\[\s*install\s*(\.[^\]]*)?\]/m.test(text) || /^\s*install\s*\./m.test(text);
}

// Read the member list from the root manifest, so a new package cannot be missed.
const { workspaces } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifestPaths = ["package.json", ...workspaces.map((w) => `${w}/package.json`)];
const manifests = manifestPaths.map((p) => [p, JSON.parse(readFileSync(join(root, p), "utf8"))]);
const members = new Set(manifests.slice(1).map(([, m]) => m.name));

test("the detector rejects ranges and accepts exact versions", () => {
  expect(nonExact({ dependencies: { a: "1.9.21" } })).toEqual([]);
  for (const version of ["^1.9.21", "~1.9.21", ">=1.0.0", "1.x", "latest", "1.9", "*", "workspace:*"]) {
    expect(nonExact({ dependencies: { a: version } })).toEqual([{ section: "dependencies", name: "a", version }]);
  }
});

test("the detector allows workspace:* only for a workspace member name", () => {
  const manifest = { dependencies: { "console-client-core": "workspace:*" } };
  expect(nonExact(manifest, members)).toEqual([]);
  expect(nonExact({ dependencies: { "left-pad": "workspace:*" } }, members)).toEqual([
    { section: "dependencies", name: "left-pad", version: "workspace:*" },
  ]);
});

for (const [path, manifest] of manifests) {
  test(`every dependency in ${path} is an exact version`, () => {
    expect(nonExact(manifest, members)).toEqual([]);
  });
}

test("the root sets exact installs, an empty trustedDependencies and no install scripts", () => {
  const bunfig = readFileSync(join(root, "bunfig.toml"), "utf8");
  expect(bunfig).toMatch(/^exact\s*=\s*true\s*$/m);
  const root0 = manifests[0][1];
  expect(root0.trustedDependencies).toEqual([]);
});

test("the install detector catches [install], sub-tables and dotted keys", () => {
  for (const text of [
    "[install]\nexact = true\n",
    "  [install]\n",
    "[install.scopes]\n\"@x\" = \"https://example.invalid/\"\n",
    "[install.scopes]\n",
    "install.registry = \"https://example.invalid/\"\n",
    "  install.exact = true\n",
  ]) {
    expect(setsInstall(text)).toBe(true);
  }
  for (const text of [
    "[test]\npreload = [\"x\"]\n",
    "# [install] is only a comment here\n[test]\n",
    "reinstall = true\n",
  ]) {
    expect(setsInstall(text)).toBe(false);
  }
});

test("no workspace member bunfig.toml sets an [install] section", () => {
  for (const w of workspaces) {
    const path = join(root, w, "bunfig.toml");
    if (!existsSync(path)) continue;
    expect(setsInstall(readFileSync(path, "utf8"))).toBe(false);
  }
});
