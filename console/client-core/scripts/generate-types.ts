// ADR 0040 D3 (client-core): types and runtime shapes generated from the committed ADR 0039
// OpenAPI file. No generator dependency: this script reads the few keywords the server emits
// and refuses any other keyword, so a new shape in openapi.json fails here, not at run time.
//
// Usage (in console/client-core):
//   bun run generate        write src/api-schema.gen.ts
//   bun run check-generated exit 1 when the committed file is stale (the test does the same)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const OPENAPI_PATH = join(HERE, "..", "..", "cerberus_investigator", "openapi.json");
export const OUTPUT_PATH = join(HERE, "..", "src", "api-schema.gen.ts");

const REF_PREFIX = "#/components/schemas/";
const STREAM_TYPE = "text/event-stream";
// A schema name that would shadow a global in the generated module is renamed here.
const RENAMED: Record<string, string> = { Error: "ErrorBody" };
const KEYWORDS = new Set([
  "type", "title", "description", "properties", "required", "additionalProperties", "items",
  "$ref", "const", "enum", "pattern", "maxLength", "minLength", "default", "oneOf", "discriminator",
]);

type Json = any; // the OpenAPI file is read as plain JSON; each node is checked below

interface Out {
  ts: string;
  rt: string;
}

function fail(path: string, why: string): never {
  throw new Error(`generate-types: ${why} at ${path}`);
}

function checkKeys(node: Json, path: string): void {
  for (const key of Object.keys(node)) {
    if (!KEYWORDS.has(key)) fail(path, `unsupported keyword "${key}"`);
  }
}

function refName(ref: string, path: string): string {
  if (!ref.startsWith(REF_PREFIX)) fail(path, `unsupported reference ${JSON.stringify(ref)}`);
  return ref.slice(REF_PREFIX.length);
}

function propKey(key: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : JSON.stringify(key);
}

/** Turn one OpenAPI schema node into a TypeScript type (ts) and a runtime Node literal (rt). */
function emit(node: Json, path: string): Out {
  checkKeys(node, path);
  if (node.$ref !== undefined) {
    const name = refName(node.$ref, path);
    return { ts: RENAMED[name] ?? name, rt: `{ t: "ref", name: ${JSON.stringify(name)} }` };
  }
  if (node.const !== undefined) {
    const v = JSON.stringify(node.const);
    return { ts: v, rt: `{ t: "const", v: ${v} }` };
  }
  if (node.enum !== undefined) {
    if (!node.enum.every((v: unknown) => typeof v === "string")) fail(path, "non-string enum");
    return {
      ts: node.enum.map((v: string) => JSON.stringify(v)).join(" | "),
      rt: `{ t: "enum", values: ${JSON.stringify(node.enum)} }`,
    };
  }
  if (node.oneOf !== undefined) {
    const members = node.oneOf.map((m: Json, i: number) => emit(m, `${path}.oneOf[${i}]`));
    return {
      ts: members.map((m: Out) => m.ts).join(" | "),
      rt: `{ t: "union", members: [${members.map((m: Out) => m.rt).join(", ")}] }`,
    };
  }
  switch (node.type) {
    case "string": {
      const parts = [`t: "string"`];
      if (node.pattern !== undefined) parts.push(`pattern: ${JSON.stringify(node.pattern)}`);
      if (node.minLength !== undefined) parts.push(`minLength: ${Number(node.minLength)}`);
      if (node.maxLength !== undefined) parts.push(`maxLength: ${Number(node.maxLength)}`);
      return { ts: "string", rt: `{ ${parts.join(", ")} }` };
    }
    case "integer":
      return { ts: "number", rt: `{ t: "integer" }` };
    case "boolean":
      return { ts: "boolean", rt: `{ t: "boolean" }` };
    case "array": {
      if (node.items === undefined) fail(path, "array without items");
      const items = emit(node.items, `${path}.items`);
      return { ts: `(${items.ts})[]`, rt: `{ t: "array", items: ${items.rt} }` };
    }
    case "object":
      return emitObject(node, path);
    default:
      fail(path, `unsupported type ${JSON.stringify(node.type)}`);
  }
}

function emitObject(node: Json, path: string): Out {
  const additional = node.additionalProperties;
  if (node.properties === undefined) {
    // A map, such as the tool arguments: string keys, one value type.
    if (additional === undefined || additional === false || additional === true) {
      fail(path, "object without properties needs an additionalProperties schema");
    }
    const values = emit(additional, `${path}.additionalProperties`);
    return { ts: `Record<string, ${values.ts}>`, rt: `{ t: "map", values: ${values.rt} }` };
  }
  if (additional !== false) fail(path, "object with properties must set additionalProperties: false");
  const required: string[] = node.required ?? [];
  const lines: string[] = [];
  const rtProps: string[] = [];
  for (const [key, child] of Object.entries<Json>(node.properties)) {
    const out = emit(child, `${path}.${key}`);
    const optional = required.includes(key) ? "" : "?";
    lines.push(`  ${propKey(key)}${optional}: ${out.ts};`);
    rtProps.push(`${propKey(key)}: ${out.rt}`);
  }
  for (const name of required) {
    if (node.properties[name] === undefined) fail(path, `required key ${name} has no property`);
  }
  return {
    ts: `{\n${lines.join("\n")}\n}`,
    rt: `{ t: "object", props: { ${rtProps.join(", ")} }, required: ${JSON.stringify(required)}, closed: true }`,
  };
}

/** The operation table and the streamed event union, from the paths. */
function operations(doc: Json): { ops: Record<string, { method: string; path: string }>; stream: string[] } {
  const ops: Record<string, { method: string; path: string }> = {};
  let stream: string[] | null = null;
  for (const [path, item] of Object.entries<Json>(doc.paths)) {
    for (const method of ["get", "post", "put", "patch", "delete"]) {
      const op = item[method];
      if (op === undefined) continue;
      if (typeof op.operationId !== "string") fail(path, "operation without operationId");
      if (ops[op.operationId]) fail(path, `duplicate operationId ${op.operationId}`);
      ops[op.operationId] = { method: method.toUpperCase(), path };
      const media = op.responses?.["200"]?.content?.[STREAM_TYPE];
      if (media !== undefined) {
        if (stream !== null) fail(path, "more than one event stream");
        const members = media.schema?.oneOf;
        if (!Array.isArray(members) || media.schema?.discriminator?.propertyName !== "type") {
          fail(path, "event stream must be a oneOf with a type discriminator");
        }
        stream = members.map((m: Json, i: number) => refName(m.$ref ?? "", `${path}.oneOf[${i}]`));
      }
    }
  }
  if (stream === null) fail("paths", "no event stream found");
  return { ops, stream };
}

export function render(doc: Json): string {
  const schemas: Record<string, Json> = doc.components?.schemas ?? {};
  const names = Object.keys(schemas);
  const types: string[] = [];
  const nodes: string[] = [];
  for (const name of names) {
    const out = emit(schemas[name], `components.schemas.${name}`);
    types.push(`export type ${RENAMED[name] ?? name} = ${out.ts};`);
    nodes.push(`  ${JSON.stringify(name)}: ${out.rt},`);
  }
  const { ops, stream } = operations(doc);
  for (const name of stream) {
    if (!schemas[name]) fail("paths", `event ${name} is not a component`);
  }
  const streamNames = stream.map((n) => RENAMED[n] ?? n);
  types.push(`export type StreamEvent = ${streamNames.join(" | ")};`);
  nodes.push(
    `  "StreamEvent": { t: "union", members: [${stream
      .map((n) => `{ t: "ref", name: ${JSON.stringify(n)} }`)
      .join(", ")}] },`,
  );
  const opLines = Object.entries(ops).map(
    ([id, v]) => `  ${propKey(id)}: { method: ${JSON.stringify(v.method)}, path: ${JSON.stringify(v.path)} },`,
  );
  return [
    "// GENERATED by scripts/generate-types.ts from cerberus_investigator/openapi.json. Do not edit.",
    "// Regenerate with `bun run generate` in console/client-core. A test fails when this is stale.",
    "/* eslint-disable */",
    "",
    'import type { Node } from "./node";',
    "",
    ...types,
    "",
    "export const OPERATIONS = {",
    ...opLines,
    "} as const;",
    "",
    "export const SCHEMAS: Readonly<Record<string, Node>> = {",
    ...nodes,
    "};",
    "",
  ].join("\n");
}

if (import.meta.main) {
  const text = render(JSON.parse(readFileSync(OPENAPI_PATH, "utf8")));
  if (process.argv.includes("--check")) {
    const committed = readFileSync(OUTPUT_PATH, "utf8");
    if (committed !== text) {
      console.error("api-schema.gen.ts is stale: run bun run generate");
      process.exit(1);
    }
    console.log("api-schema.gen.ts is current");
  } else {
    writeFileSync(OUTPUT_PATH, text);
    console.log(`wrote ${OUTPUT_PATH}`);
  }
}
