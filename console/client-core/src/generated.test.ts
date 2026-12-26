import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { OUTPUT_PATH, OPENAPI_PATH, render } from "../scripts/generate-types";
import { EVENT_TYPES } from "./events";
import { OPERATIONS, SCHEMAS } from "./api-schema.gen";

const openapi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8"));

test("the committed api-schema.gen.ts matches openapi.json (fails on drift)", () => {
  expect(readFileSync(OUTPUT_PATH, "utf8")).toBe(render(openapi));
});

test("the generator is deterministic", () => {
  expect(render(openapi)).toBe(render(structuredClone(openapi)));
});

test("the generator refuses a keyword it does not know", () => {
  const doc = structuredClone(openapi);
  doc.components.schemas.Model.patternProperties = { "^x": { type: "string" } };
  expect(() => render(doc)).toThrow(/unsupported keyword "patternProperties"/);
});

test("the generator refuses an open object", () => {
  const doc = structuredClone(openapi);
  delete doc.components.schemas.Model.additionalProperties;
  expect(() => render(doc)).toThrow(/additionalProperties: false/);
});

test("the event names are the seven the OpenAPI file lists", () => {
  expect([...EVENT_TYPES].sort()).toEqual(["compaction", "context", "tool_call", "tool_result", "turn_done", "turn_failed", "turn_started"]);
});

test("the operation table has the fourteen routes, each with its method", () => {
  expect(OPERATIONS).toEqual({
    getRun: { method: "GET", path: "/api/inv/sessions/{session_id}/run" },
    listFindings: { method: "GET", path: "/api/inv/findings" },
    getPolicy: { method: "GET", path: "/api/inv/policy" },
    getRules: { method: "GET", path: "/api/inv/rules" },
    awsView: { method: "GET", path: "/api/inv/aws/{command}" },
    listModels: { method: "GET", path: "/api/inv/models" },
    listSessions: { method: "GET", path: "/api/inv/sessions" },
    createSession: { method: "POST", path: "/api/inv/sessions" },
    createTurn: { method: "POST", path: "/api/inv/sessions/{session_id}/turns" },
    streamEvents: { method: "GET", path: "/api/inv/sessions/{session_id}/events" },
    getHistory: { method: "GET", path: "/api/inv/sessions/{session_id}/history" },
    cancelTurn: { method: "POST", path: "/api/inv/sessions/{session_id}/cancel" },
    deleteSession: { method: "POST", path: "/api/inv/sessions/{session_id}/delete" },
    createDecision: { method: "POST", path: "/api/inv/decisions" },
  });
});

test("every name a shape refers to exists", () => {
  const json = JSON.stringify(SCHEMAS);
  for (const ref of json.matchAll(/"name":"([A-Za-z]+)"/g)) expect(Object.hasOwn(SCHEMAS, ref[1])).toBe(true);
});
