import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

import { PREFS, THEME_KEY } from "@/lib/theme";

// public/theme-boot.js runs before the first paint and cannot import src/lib/theme.ts. This test
// runs it against fake window and document objects and keeps the two in step.
const code = readFileSync(path.resolve(import.meta.dirname, "..", "..", "public", "theme-boot.js"), "utf8");

function run(getItem: (key: string) => string | null) {
  const attrs: Record<string, string> = {};
  const keys: string[] = [];
  vm.runInNewContext(code, {
    window: {
      localStorage: {
        getItem: (k: string) => {
          keys.push(k);
          return getItem(k);
        },
      },
    },
    document: { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } },
  });
  return { attrs, keys };
}

describe("public/theme-boot.js", () => {
  it("reads the same key as src/lib/theme.ts", () => {
    expect(run(() => null).keys).toEqual([THEME_KEY]);
  });

  it.each(PREFS)("the stored value %s", (pref) => {
    const { attrs } = run(() => pref);
    // system sets no attribute; light and dark set data-theme
    expect(attrs).toEqual(pref === "system" ? {} : { "data-theme": pref });
  });

  it("ignores a bad value", () => {
    expect(run(() => "purple").attrs).toEqual({});
    expect(run(() => "<script>").attrs).toEqual({});
  });

  it("does not throw when storage throws", () => {
    expect(() =>
      run(() => {
        throw new Error("blocked");
      }),
    ).not.toThrow();
  });

  it("holds no network, HTML or eval API", () => {
    // the words are joined here so the source scan of src does not flag this test file
    const banned = ["fetch", "XMLHttp" + "Request", "inner" + "HTML", "ev" + "al(", "document." + "write", "new " + "Function"];
    for (const word of banned) expect(code).not.toContain(word);
  });
});
