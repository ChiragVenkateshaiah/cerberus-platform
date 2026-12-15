import { afterEach, expect, test } from "bun:test";
import { ttAllowScript } from "./tt-policy";

// Runs the generated script with a fake trustedTypes and returns the default policy it creates.
type Rules = {
  createHTML: (input: unknown) => string;
  createScript: (input: unknown) => string;
  createScriptURL: (input: unknown) => string;
};
const g = globalThis as unknown as { trustedTypes?: unknown };
afterEach(() => {
  delete g.trustedTypes;
});

function loadPolicy(allowed: readonly string[]): { name: string; rules: Rules } {
  const made: { name: string; rules: Rules }[] = [];
  g.trustedTypes = {
    createPolicy(name: string, rules: Rules) {
      made.push({ name, rules });
      return rules;
    },
  };
  new Function(ttAllowScript(allowed))();
  expect(made.length).toBe(1);
  return made[0];
}

const ALLOWED = `<p class="p-6 text-lg">Probe line.`;
const policy = () => loadPolicy([ALLOWED]);

test("the policy is the default policy", () => {
  expect(policy().name).toBe("default");
});

test("an allowed string passes unchanged", () => {
  expect(policy().rules.createHTML(ALLOWED)).toBe(ALLOWED);
});

test("an unknown string is refused", () => {
  expect(() => policy().rules.createHTML("<p>other</p>")).toThrow(TypeError);
});

test("an img with onerror is refused", () => {
  expect(() => policy().rules.createHTML("<img src=x onerror=alert(1)>")).toThrow(TypeError);
});

test("a script element is refused", () => {
  expect(() => policy().rules.createHTML("<script>alert(1)</script>")).toThrow(TypeError);
});

test("near misses of an allowed string are refused", () => {
  const rules = policy().rules;
  expect(() => rules.createHTML(`${ALLOWED} `)).toThrow(TypeError);
  expect(() => rules.createHTML(ALLOWED.replace("p-6", "p-7"))).toThrow(TypeError);
  expect(() => rules.createHTML(ALLOWED.replace("Probe", "probe"))).toThrow(TypeError);
  expect(() => rules.createHTML(ALLOWED.slice(0, -1))).toThrow(TypeError);
});

test("a non-string input is refused", () => {
  expect(() => policy().rules.createHTML(42)).toThrow(TypeError);
  expect(() => policy().rules.createHTML(null)).toThrow(TypeError);
});

test("an empty list refuses every string", () => {
  expect(() => loadPolicy([]).rules.createHTML(ALLOWED)).toThrow(TypeError);
});

test("createScript is refused", () => {
  expect(() => policy().rules.createScript("alert(1)")).toThrow(TypeError);
});

test("createScriptURL is refused", () => {
  expect(() => policy().rules.createScriptURL("https://example.invalid/x.js")).toThrow(TypeError);
});

test("the script does nothing when trustedTypes is absent", () => {
  expect(() => new Function(ttAllowScript([ALLOWED]))()).not.toThrow();
});

test("the generated script embeds the list as JSON and has no unsafe directive", () => {
  const src = ttAllowScript([ALLOWED, ALLOWED]);
  expect(src).toContain(JSON.stringify([ALLOWED]));
  expect(src).not.toContain("unsafe");
});
