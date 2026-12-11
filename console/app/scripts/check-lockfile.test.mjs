import { describe, expect, it } from "vitest";

import { badResolved } from "./check-lockfile.mjs";

describe("lockfile check", () => {
  it("accepts registry URLs and entries without resolved", () => {
    const lock = {
      packages: {
        "": { name: "x" },
        "node_modules/a": { resolved: "https://registry.npmjs.org/a/-/a-1.0.0.tgz" },
        "node_modules/link": { link: true },
      },
    };
    expect(badResolved(lock)).toEqual([]);
  });

  it("rejects a non-registry URL", () => {
    const lock = {
      packages: {
        "node_modules/evil": { resolved: "https://registry.npmjs.org.evil.example/e.tgz" },
        "node_modules/git": { resolved: "git+ssh://git@github.com/x/y.git" },
      },
    };
    expect(badResolved(lock).map((b) => b.name)).toEqual(["node_modules/evil", "node_modules/git"]);
  });
});
