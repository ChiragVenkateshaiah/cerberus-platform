// Step 21.20h (ADR 0039, ADR 0040 D3): the API reference, written from the committed OpenAPI file.
// It reuses the checks of generate-types.ts: a file the types generator refuses, this one refuses
// too. No generator dependency. A test fails when docs/console-api.md is stale.
//
// Usage (in console/client-core):
//   bun run generate-doc    write docs/console-api.md
//   bun run check-doc       exit 1 when the committed file is stale (the test does the same)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OPENAPI_PATH, render } from "./generate-types";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DOC_PATH = join(HERE, "..", "..", "..", "docs", "console-api.md");

const REF_PREFIX = "#/components/schemas/";
const METHODS = ["get", "post", "put", "patch", "delete"];
const STREAM_TYPE = "text/event-stream";

type Json = any; // the OpenAPI file is read as plain JSON; render() has checked its shapes

/** A table cell: one line, and a pipe cannot end the cell early. Descriptions are data, so they stay text. */
export function cell(text: string): string {
  // Every match is replaced (the /g flag). A backslash goes first, so the escapes added after it are kept.
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r\n|\r|\n/g, " ");
}

function refName(ref: string): string {
  return ref.startsWith(REF_PREFIX) ? ref.slice(REF_PREFIX.length) : ref;
}

/** A short type text for one schema node, with its limits. A $ref shows the schema name. */
function describe(node: Json): string {
  if (node.$ref !== undefined) return `\`${refName(node.$ref)}\``;
  if (node.const !== undefined) return `\`${JSON.stringify(node.const)}\``;
  if (node.enum !== undefined) return node.enum.map((v: string) => `\`"${v}"\``).join(" or ");
  if (node.oneOf !== undefined) return node.oneOf.map(describe).join(" or ");
  switch (node.type) {
    case "string": {
      const limits: string[] = [];
      if (node.minLength !== undefined) limits.push(`at least ${node.minLength} characters`);
      if (node.maxLength !== undefined) limits.push(`at most ${node.maxLength} characters`);
      if (node.pattern !== undefined) limits.push(`matches \`${node.pattern}\``);
      return ["string", ...limits].join(", ");
    }
    case "integer": {
      const range = node.minimum !== undefined && node.maximum !== undefined
        ? ` (${node.minimum} to ${node.maximum})`
        : "";
      return `integer${range}`;
    }
    case "array":
      return `array of ${describe(node.items)}`;
    case "object":
      return node.properties === undefined ? `map of ${describe(node.additionalProperties)}` : "object";
    default:
      return String(node.type);
  }
}

function operationTable(doc: Json): string[] {
  const lines = [
    "| Method | Path | Operation | Summary | Responses |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const [path, item] of Object.entries<Json>(doc.paths)) {
    for (const method of METHODS) {
      const op = item[method];
      if (op === undefined) continue;
      const codes = Object.keys(op.responses).join(", ");
      lines.push(`| ${method.toUpperCase()} | \`${path}\` | \`${op.operationId}\` | ${cell(op.summary ?? "")} | ${codes} |`);
    }
  }
  return lines;
}

function operationSections(doc: Json): string[] {
  const out: string[] = [];
  for (const [path, item] of Object.entries<Json>(doc.paths)) {
    for (const method of METHODS) {
      const op = item[method];
      if (op === undefined) continue;
      out.push(`## \`${op.operationId}\``, "", `\`${method.toUpperCase()} ${path}\``, "");
      if (op.description !== undefined) out.push(cell(op.description), "");
      // A path-level parameter is shared by the methods of the path; the operation list is the rest.
      const params: Json[] = [...(item.parameters ?? []), ...(op.parameters ?? [])];
      if (params.length > 0) {
        out.push("| Name | In | Required | Type | Description |", "| --- | --- | --- | --- | --- |");
        for (const p of params) {
          out.push(`| \`${p.name}\` | ${p.in} | ${p.required ? "yes" : "no"} | ${cell(describe(p.schema))} | ${cell(p.description ?? "")} |`);
        }
        out.push("");
      }
      const body = op.requestBody?.content?.["application/json"]?.schema;
      if (body !== undefined) out.push(`Request body: ${describe(body)} (JSON).`, "");
      out.push("Responses:", "");
      for (const [code, res] of Object.entries<Json>(op.responses)) {
        out.push(`- ${code}: ${cell(res.description ?? "")}`);
      }
      out.push("");
    }
  }
  return out;
}

function streamSection(doc: Json): string[] {
  for (const item of Object.values<Json>(doc.paths)) {
    for (const op of Object.values<Json>(item)) {
      const media = op?.responses?.["200"]?.content?.[STREAM_TYPE];
      if (media === undefined) continue;
      const names = media.schema.oneOf.map((m: Json) => `- \`${refName(m.$ref)}\``);
      return [
        "## Event stream",
        "",
        `The route \`streamEvents\` sends \`${STREAM_TYPE}\`. The event type is the \`type\` field (the discriminator).`,
        "",
        ...names,
        "",
      ];
    }
  }
  return [];
}

function schemaSections(doc: Json): string[] {
  const out: string[] = ["## Schemas", ""];
  for (const [name, node] of Object.entries<Json>(doc.components.schemas)) {
    out.push(`### \`${name}\``, "");
    if (node.description !== undefined) out.push(cell(node.description), "");
    if (node.properties === undefined) {
      out.push(`Type: ${describe(node)}.`, "");
      continue;
    }
    const required: string[] = node.required ?? [];
    out.push("| Field | Type | Required | Description |", "| --- | --- | --- | --- |");
    for (const [key, child] of Object.entries<Json>(node.properties)) {
      out.push(`| \`${key}\` | ${cell(describe(child))} | ${required.includes(key) ? "yes" : "no"} | ${cell(child.description ?? "")} |`);
    }
    out.push("");
  }
  return out;
}

/** The whole reference. It is pure: the same document always gives the same text. */
export function renderDoc(doc: Json): string {
  // Refuses an unknown keyword or shape with the same message as the types generator.
  render(doc);
  const scheme = Object.values<Json>(doc.components.securitySchemes ?? {})[0];
  // The release is the repo VERSION (21.21 S2). The API version is the info.version "1".
  const release = doc.info["x-cerberus-release"];
  if (typeof release !== "string") throw new Error("openapi.json has no info.x-cerberus-release");
  const lines: string[] = [
    "<!-- GENERATED by console/client-core/scripts/generate-api-doc.ts from console/cerberus_investigator/openapi.json. Do not edit. -->",
    "<!-- Regenerate with `make console-api-doc`. A test fails when this file is stale. -->",
    "",
    `# ${doc.info.title}`,
    "",
    `${doc.info.description}`,
    "",
    `Release ${release}, API version ${doc.info.version}. OpenAPI ${doc.openapi}.`,
    "",
    "## Authentication",
    "",
    `Send the token in the \`${scheme.name}\` header. The token is never sent in the URL.`,
    "The token is read from a file on the owner's machine (ADR 0039 D3). A client does not print it.",
    "",
    "## Routes",
    "",
    ...operationTable(doc),
    "",
    ...operationSections(doc),
    ...streamSection(doc),
    ...schemaSections(doc),
  ];
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n*$/, "\n");
}

if (import.meta.main) {
  const text = renderDoc(JSON.parse(readFileSync(OPENAPI_PATH, "utf8")));
  if (process.argv.includes("--check")) {
    if (readFileSync(DOC_PATH, "utf8") !== text) {
      console.error("docs/console-api.md is stale: run make console-api-doc");
      process.exit(1);
    }
    console.log("docs/console-api.md is current");
  } else {
    writeFileSync(DOC_PATH, text);
    console.log(`wrote ${DOC_PATH}`);
  }
}
