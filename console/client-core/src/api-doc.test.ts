// The API reference (docs/console-api.md, step 21.20h) is written from openapi.json. These tests
// fail when the committed file is stale, the same way generated.test.ts does for the types.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DOC_PATH, renderDoc } from "../scripts/generate-api-doc";
import { OPENAPI_PATH } from "../scripts/generate-types";

const openapi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8"));

test("the committed docs/console-api.md matches openapi.json (fails on drift)", () => {
  expect(readFileSync(DOC_PATH, "utf8")).toBe(renderDoc(openapi));
});

test("the reference is deterministic", () => {
  expect(renderDoc(openapi)).toBe(renderDoc(structuredClone(openapi)));
});

test("a changed summary in openapi.json changes the reference", () => {
  const doc = structuredClone(openapi);
  doc.paths["/api/inv/models"].get.summary = "Changed summary.";
  expect(renderDoc(doc)).not.toBe(renderDoc(openapi));
  expect(renderDoc(doc)).toContain("Changed summary.");
});

test("the reference refuses a keyword the types generator refuses", () => {
  const doc = structuredClone(openapi);
  doc.components.schemas.Model.patternProperties = { "^x": { type: "string" } };
  expect(() => renderDoc(doc)).toThrow(/unsupported keyword "patternProperties"/);
});

test("every route and every schema is named in the reference", () => {
  const text = renderDoc(openapi);
  for (const path of Object.keys(openapi.paths)) expect(text).toContain(`\`${path}\``);
  for (const name of Object.keys(openapi.components.schemas)) expect(text).toContain(`\`${name}\``);
});

test("a pipe or a line break in a description cannot break a table row", () => {
  const doc = structuredClone(openapi);
  doc.components.schemas.Model.properties.label.description = "a | b\nc";
  const row = renderDoc(doc)
    .split("\n")
    .find((line) => line.startsWith("| `label` |"));
  expect(row).toBe("| `label` | string | yes | a \\| b c |");
});
