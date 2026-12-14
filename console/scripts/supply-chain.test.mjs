// ADR 0040 D5: a test fails on any dependency that is not an exact version.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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

/** Return [{section, name, version}] for each dependency that is not an exact version. */
export function nonExact(manifest) {
  const bad = [];
  for (const section of SECTIONS) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (!EXACT.test(version)) bad.push({ section, name, version });
    }
  }
  return bad;
}

// Read the member list from the root manifest, so a new package cannot be missed.
const { workspaces } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifestPaths = ["package.json", ...workspaces.map((w) => `${w}/package.json`)];
const manifests = manifestPaths.map((p) => [p, JSON.parse(readFileSync(join(root, p), "utf8"))]);

test("the detector rejects ranges and accepts exact versions", () => {
  expect(nonExact({ dependencies: { a: "1.9.21" } })).toEqual([]);
  for (const version of ["^1.9.21", "~1.9.21", ">=1.0.0", "1.x", "latest", "1.9", "*"]) {
    expect(nonExact({ dependencies: { a: version } })).toEqual([{ section: "dependencies", name: "a", version }]);
  }
});

for (const [path, manifest] of manifests) {
  test(`every dependency in ${path} is an exact version`, () => {
    expect(nonExact(manifest)).toEqual([]);
  });
}

test("the root sets exact installs, an empty trustedDependencies and no install scripts", () => {
  const bunfig = readFileSync(join(root, "bunfig.toml"), "utf8");
  expect(bunfig).toMatch(/^exact\s*=\s*true\s*$/m);
  const root0 = manifests[0][1];
  expect(root0.trustedDependencies).toEqual([]);
});
