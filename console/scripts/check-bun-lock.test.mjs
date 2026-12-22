import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { badEntries, badRegistryConfig, parseBunLock, REGISTRY } from "./check-bun-lock.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const INTEGRITY = "sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==";

test("accepts the default registry (empty field) and workspace links", () => {
  const lock = parseBunLock(`{
    "lockfileVersion": 2,
    "packages": {
      "console-web": ["console-web@workspace:web"],
      "is-number": ["is-number@7.0.0", "", {}, "${INTEGRITY}"],
    },
  }`);
  expect(badEntries(lock)).toEqual([]);
});

test("accepts the explicit npm registry URL", () => {
  const lock = { packages: { x: ["x@1.0.0", REGISTRY, {}, INTEGRITY] } };
  expect(badEntries(lock)).toEqual([]);
});

test("rejects an entry from another registry", () => {
  const lock = { packages: { evil: ["evil@1.0.0", "https://example.com/", {}, INTEGRITY] } };
  expect(badEntries(lock)).toEqual([{ name: "evil", problem: 'registry is "https://example.com/"' }]);
});

test("rejects an entry with no integrity hash", () => {
  const lock = { packages: { nohash: ["nohash@1.0.0", "", {}] } };
  expect(badEntries(lock)).toEqual([{ name: "nohash", problem: "no integrity hash" }]);
});

test("rejects a registry config that points elsewhere", () => {
  expect(badRegistryConfig({ "bunfig.toml": 'registry = "https://example.com/"\n' })).toHaveLength(1);
  expect(badRegistryConfig({ "bunfig.toml": "[install]\nexact = true\n" })).toEqual([]);
});

test("rejects every config form that sets another registry", () => {
  const url = "https://example.com/";
  for (const toml of [
    `install.registry = "${url}"`,
    `[install]\nregistry = { url = "${url}" }`,
    `[install.scopes]\nfoo = "${url}"`,
    `[install.scopes.foo]\nurl = "${url}"`,
  ]) {
    expect(badRegistryConfig({ "bunfig.toml": toml })).toHaveLength(1);
  }
  expect(badRegistryConfig({ ".npmrc": `@foo:registry=${url}\n` })).toHaveLength(1);
  expect(badRegistryConfig({ ".npmrc": `# registry=${url}\nregistry=${REGISTRY}\n` })).toEqual([]);
});

test("rejects an empty hash and a package posing as a workspace link", () => {
  expect(badEntries({ packages: { a: ["a@1.0.0", "", {}, "sha512-"] } })).toHaveLength(1);
  expect(badEntries({ packages: { a: ["a@https://example.com/@workspace:a", "", {}] } })).toHaveLength(1);
});

test("the committed console/bun.lock passes", () => {
  const lock = parseBunLock(readFileSync(join(here, "..", "bun.lock"), "utf8"));
  expect(Object.keys(lock.packages).length).toBeGreaterThan(0);
  expect(badEntries(lock)).toEqual([]);
});
