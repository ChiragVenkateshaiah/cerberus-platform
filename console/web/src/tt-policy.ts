// ADR 0040 D6. The default Trusted Types policy. It accepts an HTML string only when the build
// collected that exact string from a Solid template() call. Every other string is refused.
// The policy never passes everything: no unsafe-* directive is needed for it.

// Returns the source of dist/tt-allow.js. The script is classic-safe: no inline code is needed
// to load it, and the list is embedded as JSON. The logic is kept in this one string so the
// test runs the same bytes that the browser runs.
export function ttAllowScript(allowed: readonly string[]): string {
  const list = JSON.stringify([...new Set(allowed)].sort());
  return `(function () {
  "use strict";
  var tt = globalThis.trustedTypes;
  if (!tt || typeof tt.createPolicy !== "function") return;
  var allowed = new Set(${list});
  tt.createPolicy("default", {
    createHTML: function (input) {
      if (typeof input === "string" && allowed.has(input)) return input;
      throw new TypeError("Trusted Types: HTML string is not in the build allow-list");
    },
    createScript: function () {
      throw new TypeError("Trusted Types: script text is refused");
    },
    createScriptURL: function () {
      throw new TypeError("Trusted Types: script URL is refused");
    }
  });
})();
`;
}
