// ADR 0040 D6: a static scan of src/. It bans the APIs that parse markup or run text, the tags and
// attributes that load or submit anything, the APIs that could leak the token (ADR 0039 D3), and the
// storage and URL APIs that could keep it. Only src/ is scanned. The build files (tt-allow-plugin.ts,
// vite.config.ts) and e2e/ are not scanned: they are build and test code.
// The scan reads the whole file text, so a match may span lines. It does not strip comments: a banned
// word in a comment is a hit too. A hit is fixed by rewording the comment.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = import.meta.dir;

// Rules for every non-test file. Each one is a regex over the whole text. \s matches a newline.
// `skipIn` lists the file names the rule does not apply to.
const RULES: { rule: string; re: RegExp; skipIn?: string[] }[] = [
  { rule: "innerHTML", re: /\binnerHTML\b/ },
  { rule: "dangerouslySetInnerHTML", re: /\bdangerouslySetInnerHTML\b/ },
  { rule: "outerHTML", re: /\bouterHTML\b/ },
  { rule: "insertAdjacentHTML", re: /\binsertAdjacentHTML\b/ },
  { rule: "document.write", re: /\bdocument\s*\.\s*write\b/ },
  { rule: "DOMParser", re: /\bDOMParser\b/ },
  { rule: "parseFromString", re: /\bparseFromString\b/ },
  { rule: "createContextualFragment", re: /\bcreateContextualFragment\b/ },
  { rule: "markdown package", re: /from\s+["'](?:marked|markdown-it|remark|showdown|micromark)\b/ },
  { rule: "setAttribute", re: /\bsetAttribute(?:NS|Node|NodeNS)?\b/ },
  { rule: "srcdoc", re: /\bsrcdoc\b/ },
  { rule: "<Dynamic>", re: /<Dynamic(?![\w.-])/ },
  { rule: "eval", re: /\beval\s*\(/ },
  { rule: "new Function", re: /\bnew\s+Function\b/ },
  { rule: "Function(", re: /(?<![\w$.])Function\s*\(/ },
  // The bare name: a Function value can be called later, and globalThis.Function is not a call.
  { rule: "Function", re: /\bFunction\b/ },
  // A string as the first argument runs as code. A variable or a function is not caught (see report).
  { rule: "setTimeout string", re: /\bsetTimeout\s*\(\s*["'`]/ },
  { rule: "setInterval string", re: /\bsetInterval\s*\(\s*["'`]/ },
  { rule: "globalThis[", re: /\bglobalThis\s*\[/ },
  { rule: "window[", re: /\bwindow\s*\[/ },
  { rule: "self[", re: /\bself\s*\[/ },
  { rule: "Reflect.construct", re: /\bReflect\s*\.\s*construct\b/ },
  // Tags that load a resource, submit a form, or add a base URL or an object. Each one needs a review.
  { rule: "<a>", re: /<a(?![\w-])/ },
  { rule: "<img", re: /<img(?![\w-])/ },
  { rule: "<iframe", re: /<iframe(?![\w-])/ },
  { rule: "<form", re: /<form(?![\w-])/ },
  { rule: "<script", re: /<script(?![\w-])/ },
  { rule: "<link", re: /<link(?![\w-])/ },
  { rule: "<base", re: /<base(?![\w-])/ },
  { rule: "<object", re: /<object(?![\w-])/ },
  { rule: "<embed", re: /<embed(?![\w-])/ },
  // A JSX spread on a tag (an attribute spread) can add any attribute. The object spread {...a} is not a tag.
  {
    rule: "JSX spread",
    re: /<[A-Za-z][\w.:-]*(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}))?)*\s+\{\s*\.\.\./,
    skipIn: ["safe.tsx"],
  },
  // A literal string is allowed. A value from a variable, a call or an expression is not.
  {
    rule: "non-literal href, src, title or aria-label",
    re: /\b(?:href|src|title|aria-label)=(?!"[^"{}]*"|'[^']*'|\{"[^"{}]*"\}|\{'[^'{}]*'\})/,
  },
  // Storage, cookies, and the URL or history that could keep or show the token.
  { rule: "localStorage", re: /\blocalStorage\b/ },
  { rule: "sessionStorage", re: /\bsessionStorage\b/ },
  { rule: "indexedDB", re: /\bindexedDB\b/ },
  { rule: "document.cookie", re: /\bdocument\s*\.\s*cookie\b/ },
  // The bare browser global `location` is banned, except `location.origin`. A property named `location`
  // is banned by the "location property" rule below. route.ts is the one file that reads and writes the
  // hash (location.hash). Its other members are checked by a test below, so these bare rules skip it.
  // The bare name is the browser global. A name after a dot is a data field (f.location), so it is not
  // banned here. A key (`location: string`) is not banned either, unless a `?` or `:` comes before it:
  // that is a ternary branch (`ok ? location : x`), and it stays banned.
  {
    rule: "location",
    re: /(?<![\w$.])location\b(?!\s*\.\s*origin\b)(?!\s*\??\s*:)|(?<=[?:]\s*)(?<![\w$.])location\b(?!\s*\.\s*origin\b)/,
    skipIn: ["route.ts"],
  },
  // The browser's location object, read through a browser global (`window.location`, `window?.location`).
  {
    rule: "location of a browser global",
    re: /\b(?:window|document|self|globalThis|top|parent|frames)\s*\??\.\s*location\b(?!\s*\.\s*origin\b)/,
    skipIn: ["route.ts"],
  },
  // A destructuring pattern with `location` in it, taken from a browser global (`{ location: l } = window`).
  { rule: "location destructured from a browser global", re: /\{[^{}]*\blocation\b[^{}]*\}\s*=\s*(?:window|document|self|globalThis|top|parent|frames)\b/ },
  // Any property read named `location`: `x.location`, `x?.location`, `(x).location`, `x!.location`, `x as T).location`,
  // `x /*c*/ .location`. Only the data fields in lib/security.ts and test/data.ts may use the name. The hash
  // is the one exception, and only route.ts may read it (next rule).
  {
    rule: "location property",
    re: /\.\s*location\b(?!\s*\.\s*hash\b)/,
    skipIn: ["lib/security.ts", "test/data.ts"],
  },
  // `.location.hash` is read and written by route.ts alone. Every other file, including lib/security.ts, is checked.
  {
    rule: "location.hash outside route.ts",
    re: /\.\s*location\b\s*\.\s*hash\b/,
    skipIn: ["route.ts"],
  },
  // The browser's history, read through a global. The history can be changed only through pushState or
  // replaceState, and those are banned in every file (the next rule). A bare `history.` is banned above.
  { rule: "history of a browser global", re: /\b(?:window|self|globalThis|top|parent|frames)\s*\??\.\s*history\b/ },
  { rule: "pushState or replaceState", re: /\b(?:pushState|replaceState)\b/ },
  // Other ways to reach a window or a document from an element or an event: the location is then one dot away.
  { rule: "defaultView", re: /\.\s*defaultView\b/ },
  { rule: "ownerDocument", re: /\.\s*ownerDocument\b/ },
  { rule: "contentWindow", re: /\.\s*contentWindow\b/ },
  { rule: "contentDocument", re: /\.\s*contentDocument\b/ },
  { rule: "history.", re: /\bhistory\s*\./ },
  // Ways to send the token out: a beacon, a new window, a message, a referrer, a socket or a request.
  { rule: "sendBeacon", re: /\bsendBeacon\b/ },
  { rule: "window.open", re: /\bwindow\s*\.\s*open\b/ },
  { rule: "postMessage", re: /\bpostMessage\b/ },
  { rule: "document.referrer", re: /\bdocument\s*\.\s*referrer\b/ },
  { rule: "WebSocket", re: /\bWebSocket\b/ },
  { rule: "XMLHttpRequest", re: /\bXMLHttpRequest\b/ },
  { rule: "EventSource", re: /\bEventSource\b/ },
  { rule: "console.", re: /\bconsole\s*\./ },
  { rule: "non-ASCII byte", re: /[^\x00-\x7f]/ },
];
// A JSX data child is a `{...}` between tags. It is allowed only in safe.tsx, or with a scan-ok comment
// on the child's own line or the line before. Three forms: `>{`; `> {` where more text follows on the
// line (a function body `): Promise<T> {` ends the line, so it is not a child); and `>` then a newline
// then `{`. The lookbehind skips an arrow (=>{). The last character of each match is the `{`.
const CHILD_AFTER_GT = /(?<!=)>(?:\{|[ \t]+\{[ \t]*(?=\S)|\s*\n\s*\{)/g;
// A `{` that starts a line. In a .tsx file this is a child on its own line, after text or another tag.
const CHILD_OWN_LINE = /^[ \t]*\{/gm;
const SCAN_OK = "scan-ok:";

/**
 * Check one file. `name` is its path relative to src/. Returns one "name:line rule" entry per hit.
 * The caller reads the file as latin1, so each byte is one char and non-ASCII bytes are caught.
 */
export function scanSource(name: string, text: string): string[] {
  const isSafe = name === "safe.tsx";
  const isTsx = name.endsWith(".tsx");
  const lines = text.split("\n");
  const hits = new Set<string>();
  const lineAt = (index: number) => text.slice(0, index).split("\n").length;
  const add = (index: number, rule: string) => hits.add(`${name}:${lineAt(index)} ${rule}`);
  for (const { rule, re, skipIn } of RULES) {
    if (skipIn?.includes(name)) continue;
    for (const match of text.matchAll(new RegExp(re.source, "g"))) add(match.index ?? 0, rule);
  }
  if (isTsx && !isSafe) {
    const braces: number[] = [];
    for (const match of text.matchAll(CHILD_AFTER_GT)) braces.push((match.index ?? 0) + match[0].length - 1);
    for (const match of text.matchAll(CHILD_OWN_LINE)) braces.push((match.index ?? 0) + match[0].length - 1);
    for (const at of braces) {
      const line = lineAt(at);
      const excused = lines[line - 1].includes(SCAN_OK) || (line > 1 && lines[line - 2].includes(SCAN_OK));
      if (!excused) add(at, "JSX data child without a scan-ok comment");
    }
  }
  return [...hits];
}

/** Every non-test .ts, .tsx, .js or .jsx file under dir, at any depth. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test("every source file under src/ passes the scan", () => {
  const files = sourceFiles(SRC);
  expect(files.map((f) => relative(SRC, f))).toContain("safe.tsx");
  const hits = files.flatMap((f) => scanSource(relative(SRC, f), readFileSync(f, "latin1")));
  expect(hits).toEqual([]);
});

test("the scan catches each banned pattern in a bad sample", () => {
  const bad: [string, string, string][] = [
    ["screen.tsx", `el.innerHTML = x;`, "innerHTML"],
    ["screen.tsx", `el\n  .innerHTML = x;`, "innerHTML"],
    ["screen.tsx", `return <p dangerouslySetInnerHTML={{ __html: x }} />;`, "dangerouslySetInnerHTML"],
    ["screen.tsx", `const h = el.outerHTML;`, "outerHTML"],
    ["screen.ts", `el.insertAdjacentHTML("beforeend", x);`, "insertAdjacentHTML"],
    ["screen.ts", `document.write(x);`, "document.write"],
    ["screen.ts", `document\n  .write(x);`, "document.write"],
    ["screen.ts", `const d = new DOMParser();`, "DOMParser"],
    ["screen.ts", `const doc = parser.parseFromString(x, "text/html");`, "parseFromString"],
    ["screen.ts", `const f = range.createContextualFragment(x);`, "createContextualFragment"],
    ["screen.ts", `import { marked } from "marked";`, "markdown package"],
    ["screen.ts", `import x from 'remark-gfm';`, "markdown package"],
    ["screen.ts", `el.setAttribute("href", x);`, "setAttribute"],
    ["screen.ts", `el\n  .setAttributeNS(ns, "x", v);`, "setAttribute"],
    ["screen.tsx", `return <p srcdoc="<b>x</b>" />;`, "srcdoc"],
    ["screen.tsx", `return <Dynamic component={name()} />;`, "<Dynamic>"],
    ["screen.ts", `eval(code);`, "eval"],
    ["screen.ts", `window.eval(code);`, "eval"],
    ["screen.ts", `const f = new Function("a", body);`, "new Function"],
    ["screen.ts", `const f = Function("a", body);`, "Function("],
    ["screen.ts", `const F = globalThis.Function;`, "Function"],
    ["screen.ts", `setTimeout("run()", 10);`, "setTimeout string"],
    ["screen.ts", `setTimeout(\n  "run()",\n  10);`, "setTimeout string"],
    ["screen.ts", `setInterval('run()', 10);`, "setInterval string"],
    ["screen.ts", `setInterval(\`run()\`, 10);`, "setInterval string"],
    ["screen.ts", `const f = globalThis["Function"];`, "globalThis["],
    ["screen.ts", `const f = window[name];`, "window["],
    ["screen.ts", `const f = self["eval"];`, "self["],
    ["screen.ts", `Reflect.construct(Fn, args);`, "Reflect.construct"],
    ["screen.tsx", `return <a href="x">hi</a>;`, "<a>"],
    ["screen.tsx", `return <a>hi</a>;`, "<a>"],
    ["screen.tsx", `return <a\n  href="x">hi</a>;`, "<a>"],
    ["screen.tsx", `return <img src="x" />;`, "<img"],
    ["screen.tsx", `return <img\n  alt="x" />;`, "<img"],
    ["screen.tsx", `return <iframe />;`, "<iframe"],
    ["screen.tsx", `return <form action="x" />;`, "<form"],
    ["screen.tsx", `return <form\n  method="get" />;`, "<form"],
    ["screen.tsx", `return <script />;`, "<script"],
    ["screen.tsx", `return <link rel="x" />;`, "<link"],
    ["screen.tsx", `return <base href="x" />;`, "<base"],
    ["screen.tsx", `return <object data="x" />;`, "<object"],
    ["screen.tsx", `return <embed src="x" />;`, "<embed"],
    ["screen.tsx", `return <p class="x"\n  {...props}\n/>;`, "JSX spread"],
    ["screen.tsx", `return <p {...props} />;`, "JSX spread"],
    ["screen.tsx", `return <Foo x={a()} {...rest} />;`, "JSX spread"],
    ["screen.tsx", `return <Foo x={{ a: 1 }}\n  {...rest} />;`, "JSX spread"],
    ["screen.tsx", `return <p title={name()} />;`, "non-literal href, src, title or aria-label"],
    ["screen.tsx", `return <p aria-label={label} />;`, "non-literal href, src, title or aria-label"],
    ["screen.tsx", `return <a href={url()}>x</a>;`, "non-literal href, src, title or aria-label"],
    ["screen.tsx", `return <p src={"x" + y} />;`, "non-literal href, src, title or aria-label"],
    ["screen.ts", `localStorage.setItem("k", v);`, "localStorage"],
    ["screen.ts", `sessionStorage.getItem("k");`, "sessionStorage"],
    ["screen.ts", `indexedDB.open("db");`, "indexedDB"],
    ["screen.ts", `document.cookie = "t=" + v;`, "document.cookie"],
    ["screen.ts", `document\n  .cookie = v;`, "document.cookie"],
    ["screen.ts", `const h = location.href;`, "location"],
    ["screen.ts", `window.location = url;`, "location"],
    ["screen.ts", `location.hash = "x";`, "location"],
    ["screen.ts", `location\n  .hash = "x";`, "location"],
    ["screen.ts", `location = "x";`, "location"],
    ["screen.ts", `const h = ok ? location : null;`, "location"],
    ["screen.ts", `const h = ok ?\n  location : null;`, "location"],
    ["screen.ts", `const h = { a: location };`, "location"],
    ["screen.ts", `const x = { location };`, "location"],
    ["screen.ts", `const x = {\n  location\n};`, "location"],
    ["screen.ts", `const h = window.location.hash;`, "location"],
    ["screen.ts", `const h = window.location.hash;`, "location of a browser global"],
    // Every property named location is banned, in any file but the two data-field files.
    ["screen.ts", `const h = window.location.href;`, "location property"],
    ["screen.ts", `const o = window.location.origin;`, "location property"],
    ["screen.ts", `const o = window\n  .location.origin;`, "location property"],
    ["route.ts", `const h = window.location.href;`, "location property"],
    ["screen.ts", `const h = this.location;`, "location property"],
    ["screen.ts", `const h = f?.location;`, "location property"],
    ["lib/security.ts", `const h = f.location.hash;`, "location.hash outside route.ts"],
    ["test/data.ts", `const h = f.location.hash;`, "location.hash outside route.ts"],
    // The probe lines from the review: each one must be a hit.
    ["screen.ts", `(window).location.hash=1;`, "location"],
    ["screen.ts", `window!.location.hash=1;`, "location"],
    ["screen.ts", `(window as Window).location.hash=1;`, "location"],
    ["screen.ts", `document.defaultView.location.hash=1;`, "defaultView"],
    ["screen.ts", `const w=window; w.location.hash=1;`, "location"],
    ["screen.ts", `e.view.location.hash=1;`, "location"],
    ["screen.ts", `el.ownerDocument.location.hash=1;`, "ownerDocument"],
    ["screen.ts", `this.location.hash=1;`, "location"],
    ["screen.ts", `window /*c*/ .location.hash=1;`, "location"],
    ["screen.ts", `window.history.pushState({}, "", "#x");`, "history of a browser global"],
    ["screen.ts", `window.history.pushState({}, "", "#x");`, "pushState"],
    ["screen.ts", `self.history.back();`, "history of a browser global"],
    ["screen.ts", `globalThis.history.replaceState({}, "");`, "replaceState"],
    ["screen.ts", `const w = frame.contentWindow;`, "contentWindow"],
    ["screen.ts", `const d = frame.contentDocument;`, "contentDocument"],
    ["screen.ts", `const h = window\n  .location.hash;`, "location of a browser global"],
    ["screen.ts", `const h = window?.location.href;`, "location of a browser global"],
    ["screen.ts", `const h = document.location.href;`, "location of a browser global"],
    ["screen.ts", `const h = document\n  .location.href;`, "location of a browser global"],
    ["screen.ts", `const h = self.location;`, "location of a browser global"],
    ["screen.ts", `const h = globalThis.location;`, "location of a browser global"],
    ["screen.ts", `const h = top.location;`, "location of a browser global"],
    ["screen.ts", `const h = parent.location;`, "location of a browser global"],
    ["screen.ts", `const h = frames.location;`, "location of a browser global"],
    ["screen.ts", `const { location } = window;`, "location"],
    ["screen.ts", `const { location } = window;`, "location destructured"],
    ["screen.ts", `const { location: loc } = window;`, "location destructured"],
    ["screen.ts", `({ location } = window);`, "location destructured"],
    ["screen.ts", `const { location }\n  = window;`, "location destructured"],
    ["screen.ts", `history.pushState({}, "", "/");`, "history."],
    ["screen.ts", `navigator.sendBeacon(url, body);`, "sendBeacon"],
    ["screen.ts", `window.open(url);`, "window.open"],
    ["screen.ts", `window\n  .open(url);`, "window.open"],
    ["screen.ts", `parent.postMessage(token, "*");`, "postMessage"],
    ["screen.ts", `const r = document.referrer;`, "document.referrer"],
    ["screen.ts", `const s = new WebSocket(url);`, "WebSocket"],
    ["screen.ts", `const x = new XMLHttpRequest();`, "XMLHttpRequest"],
    ["screen.ts", `const e = new EventSource(url);`, "EventSource"],
    ["screen.ts", `console.log("x");`, "console."],
    ["screen.ts", `console\n  .log("x");`, "console."],
    ["screen.ts", `const label = "café";`, "non-ASCII byte"],
    ["safe.tsx", `const x = "‮";`, "non-ASCII byte"],
    ["screen.tsx", `return <p>{value()}</p>;`, "JSX data child"],
    ["screen.tsx", `return <p>\n  {value()}\n</p>;`, "JSX data child"],
    ["screen.tsx", `return <p>\n  text\n  {value()}\n</p>;`, "JSX data child"],
    ["screen.tsx", `return <p> {value()}</p>;`, "JSX data child"],
    ["screen.tsx", `return <p>\n{value()}</p>;`, "JSX data child"],
    ["screen.tsx", `return <p>\n  {value()}\n</p>; // scan-ok: fixed text`, "JSX data child"],
    ["screen.tsx", `// scan-ok: fixed\n\nreturn <p>\n  {value()}\n</p>;`, "JSX data child"],
  ];
  for (const [name, text, rule] of bad) {
    const hits = scanSource(name, text);
    expect(hits.some((h) => h.includes(rule))).toBe(true);
  }
});

test("the scan allows look-alike names, origin reads and excused data children", () => {
  const ok: [string, string][] = [
    ["safe.tsx", `return <span class="x">{boundText(v)}</span>;`],
    ["safe.tsx", `return <p {...rest} />;`],
    ["screen.tsx", `return <p>{value()}</p>; // scan-ok: fixed text`],
    ["screen.tsx", `// scan-ok: a fixed label\nreturn <p>{label}</p>;`],
    ["screen.tsx", `const x = (\n  // scan-ok: a fixed label\n  <p>{label}</p>\n);`],
    ["screen.tsx", `const onClick = () => {\n  go();\n};`],
    ["screen.tsx", `export function view(): Promise<void> {\n  return run();\n}`],
    ["screen.tsx", `const subtitle = pick(name);`],
    ["screen.tsx", `const titleCase = "x";`],
    ["screen.tsx", `return <p title="Status" aria-label={"Close"} />;`],
    ["screen.tsx", `return <a2 />;`],
    ["screen.tsx", `return <abbr>hi</abbr>;`],
    ["screen.tsx", `return <image />;`],
    ["screen.tsx", `return <objective />;`],
    ["screen.tsx", `return <links />;`],
    ["screen.tsx", `return <embeds />;`],
    ["screen.tsx", `return <formula />;`],
    ["screen.tsx", `return <basement />;`],
    ["screen.tsx", `const next = { ...state, open: true };`],
    ["screen.tsx", `const parts = [...items];`],
    ["screen.ts", `const origin = location.origin;`],
    ["lib/security.ts", `const x = f.location;`],
    ["lib/security.ts", `const x = f\n  .location;`],
    ["lib/security.ts", `const x = f?.location;`],
    ["lib/security.ts", `const x = finding.location.path;`],
    ["test/data.ts", `const x = f.location;`],
    ["screen.ts", `interface Finding {\n  location: string;\n}`],
    ["screen.ts", `interface Finding {\n  id?: string;\n  location?: string;\n}`],
    ["lib/security.ts", `const x = { location: f.location };`],
    ["lib/security.ts", `const x = {\n  id: 1,\n  location: f.location,\n};`],
    ["screen.ts", `type T = { location?: string };`],
    ["screen.ts", `const x = relocation(1);`],
    ["screen.ts", `const x = locationName;`],
    ["screen.ts", `const x = evaluate(1);`],
    ["screen.ts", `const x = retrieval(1);`],
    ["screen.ts", `const x = myHistory.count;`],
    ["screen.ts", `const setAttributeLabel = 1;`],
    ["screen.ts", `const mysrcdoc = srcdocs;`],
    ["screen.ts", `const FunctionName = Functions;`],
    ["screen.ts", `const label = functionName(1);`],
    ["screen.ts", `const r = Reflect.ownKeys(x);`],
    ["screen.ts", `const f = globalThisValue[1];`],
    ["screen.ts", `const w = myWindow.open;`],
    ["screen.ts", `const o = window.opener;`],
    ["screen.ts", `window.openDialog(x);`],
    ["screen.ts", `setTimeout(run, 10);`],
    ["screen.ts", `setTimeout(() => run(), 10);`],
    ["screen.ts", `setInterval(tick, 10);`],
    ["screen.ts", `const label = "console-client-core";`],
    ["screen.ts", `const label = "consoles.";`],
    ["screen.ts", `const x = myConsole.log;`],
    ["screen.ts", `const x = myNavigator.sendBeacons;`],
    ["screen.ts", `const label = "marked as read";`],
    ["screen.ts", `import { parse } from "./markdown-view";`],
    ["tt-policy.ts", `createHTML: function (input) {`],
  ];
  for (const [name, text] of ok) {
    expect(scanSource(name, text)).toEqual([]);
  }
});

test("the location exemption covers route.ts only, and the other rules still apply to it", () => {
  const bad: [string, string, string][] = [
    ["route.ts", `el.innerHTML = x;`, "innerHTML"],
    ["route.ts", `eval(code);`, "eval"],
    ["route.ts", `window.open(url);`, "window.open"],
    ["route-view.ts", `window.location.hash = "#/runs";`, "location"],
    ["screen.ts", `const h = window.location.hash;`, "location"],
  ];
  for (const [name, text, rule] of bad) {
    expect(scanSource(name, text).some((h) => h.includes(rule))).toBe(true);
  }
  expect(scanSource("route.ts", `const h = window.location.hash;`)).toEqual([]);
  expect(scanSource("route.ts", `window.location.hash = "#/runs";`)).toEqual([]);
});

test("route.ts uses no other location member and no history or state API", () => {
  const text = readFileSync(join(SRC, "route.ts"), "utf8");
  const other = [...text.matchAll(/\blocation\b(?!\s*\.\s*hash\b)/g)];
  expect(other.map((m) => m.index)).toEqual([]);
  expect(text).not.toMatch(/\bhistory\s*\./);
  expect(text).not.toMatch(/\bpushState\b/);
  expect(text).not.toMatch(/\breplaceState\b/);
});
