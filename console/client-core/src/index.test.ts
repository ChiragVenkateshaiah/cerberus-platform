import { expect, test } from "bun:test";
import * as pkg from "./index";

test("console-client-core loads and exports nothing yet", () => {
  expect(Object.keys(pkg)).toEqual([]);
});
