import { parseAst, type Plugin } from "vite";
import { ttAllowScript } from "./src/tt-policy.ts";

// ADR 0040 D6. Collects every string that a module passes to Solid's template() (the string
// that Solid puts into template.innerHTML) and writes dist/tt-allow.js with the default policy.
// enforce "post" makes the plugin read the code after vite-plugin-solid has compiled JSX.
// A template() call whose first argument is not a literal stops the build: the list would be
// incomplete, so the build must not guess.

const SOLID_WEB = "solid-js/web";
type Node = { type: string; [key: string]: unknown };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

// Walks every child node. Skips the parent link, if a parser adds one.
function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const [key, child] of Object.entries(node)) {
    if (key === "parent") continue;
    const items = Array.isArray(child) ? child : [child];
    for (const item of items) if (isNode(item)) walk(item, visit);
  }
}

// Returns the template() strings of one module. Returns an empty list when it does not import
// template from solid-js/web.
export function templateStrings(program: Node, id: string): string[] {
  const names = new Set<string>();
  const namespaces = new Set<string>();
  const calls: Node[] = [];
  walk(program, (n) => {
    if (n.type === "ImportDeclaration" && (n.source as Node).value === SOLID_WEB) {
      for (const spec of n.specifiers as Node[]) {
        if (spec.type === "ImportSpecifier" && (spec.imported as Node).name === "template") {
          names.add((spec.local as Node).name as string);
        }
        if (spec.type === "ImportNamespaceSpecifier") {
          namespaces.add((spec.local as Node).name as string);
        }
      }
    }
    if (n.type === "CallExpression") calls.push(n);
  });
  const out: string[] = [];
  for (const call of calls) {
    const callee = call.callee as Node;
    const isTemplate =
      (callee.type === "Identifier" && names.has(callee.name as string)) ||
      (callee.type === "MemberExpression" &&
        !callee.computed &&
        (callee.object as Node).type === "Identifier" &&
        namespaces.has((callee.object as Node).name as string) &&
        (callee.property as Node).name === "template");
    if (!isTemplate) continue;
    const arg = (call.arguments as Node[])[0];
    if (arg?.type === "Literal" && typeof arg.value === "string") {
      out.push(arg.value);
    } else if (arg?.type === "TemplateLiteral" && (arg.expressions as Node[]).length === 0) {
      const quasi = (arg.quasis as Node[])[0] as unknown as { value: { cooked: string } };
      out.push(quasi.value.cooked);
    } else {
      throw new Error(`cerberus-tt-allow: template() call with a non-literal argument in ${id}`);
    }
  }
  return out;
}

export function ttAllow(): Plugin {
  const collected = new Set<string>();
  return {
    name: "cerberus-tt-allow",
    enforce: "post",
    transform(code, id) {
      if (!code.includes("template(")) return null;
      const program = parseAst(code) as unknown as Node;
      for (const html of templateStrings(program, id)) collected.add(html);
      return null;
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "tt-allow.js", source: ttAllowScript([...collected]) });
    },
    // Adds the loader first in <head>. Module scripts run in document order, so the policy
    // exists before the main module runs. Vite does not resolve this tag as a source file.
    transformIndexHtml() {
      return [{ tag: "script", attrs: { type: "module", src: "/tt-allow.js" }, injectTo: "head-prepend" }];
    },
  };
}
