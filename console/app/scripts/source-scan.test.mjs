import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { scanDir, scanText } from "./source-scan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("source scan", () => {
  it("finds every banned API in a hostile sample", () => {
    const hostile = [
      "<div dangerouslySetInnerHTML={{ __html: x }} />",
      "el.innerHTML = x;",
      "el.outerHTML = x;",
      "el.insertAdjacentHTML('beforeend', x);",
      "document.write(x);",
      "document . write(x);",
      "eval(x);",
      "eval (x);",
      "const f = new Function('return 1');",
    ].join("\n");
    const names = new Set(scanText(hostile).map((h) => h.name));
    expect(names).toEqual(
      new Set([
        "dangerouslySetInnerHTML",
        "innerHTML",
        "outerHTML",
        "insertAdjacentHTML",
        "document.write",
        "eval(",
        "new Function",
      ]),
    );
  });

  it("passes clean React text", () => {
    expect(scanText("export const A = () => <p>{text}</p>;\nconst evaluate = 1;")).toEqual([]);
  });

  it("reports line numbers", () => {
    expect(scanText("ok\nel.innerHTML = 1;")).toEqual([{ line: 2, name: "innerHTML" }]);
  });

  it("finds nothing in console/app/src", () => {
    expect(scanDir(path.join(here, "..", "src"))).toEqual([]);
  });
});
