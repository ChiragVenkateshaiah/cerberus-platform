import { expect, test } from "bun:test";
import * as pkg from "./index";

test("console-client-core exports the client, the stores' reducer and the parser", () => {
  for (const name of ["createApi", "createConsoleStore", "reduce", "initialState", "SseParser", "decodeFrame", "violation", "ApiError", "OPERATIONS", "SCHEMAS"]) {
    expect(Object.hasOwn(pkg, name)).toBe(true);
  }
});
