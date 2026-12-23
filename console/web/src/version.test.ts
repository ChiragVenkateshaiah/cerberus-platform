import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CERBERUS_RELEASE_LINE } from "./version";

// 21.21 S2. The footer text is a build-time constant (vite.config.ts define, from CERBERUS_RELEASE_LINE). The bun test
// has no DOM, so it checks the constant. The Playwright test e2e/version.spec.ts checks the text the footer shows.

const GEN = join(import.meta.dir, "..", "..", "client-core", "src", "version.gen.ts");

test("the release line is built from version.gen.ts", () => {
  const gen = readFileSync(GEN, "utf8");
  const pick = (name: string) => gen.match(new RegExp(`export const ${name} = "([^"]*)"`))?.[1];
  const expected = `Cerberus ${pick("CERBERUS_VERSION")} ${pick("CERBERUS_CODENAME")} (${pick("CERBERUS_STABILITY")})`;
  expect(CERBERUS_RELEASE_LINE).toBe(expected);
});

test("the release line has the form Cerberus <VERSION> <Codename> (<stability>)", () => {
  expect(CERBERUS_RELEASE_LINE).toMatch(/^Cerberus \d+\.\d+\.\d+(-(dev|rc\.\d+))? [A-Za-z]{2,32} \((alpha|beta|stable)\)$/);
});
