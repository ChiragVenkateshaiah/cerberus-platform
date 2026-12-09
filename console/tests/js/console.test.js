"use strict";
// Behaviour of the Cerberus Console shell script with a small fake DOM (plan 19.1b PR1).
// Run: node --test console/tests/js/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO = path.join(__dirname, "..", "..", "..");
const c = require(path.join(REPO, "console", "cerberus_landing", "static", "console.js"));
const EXPLORER = JSON.parse(
  fs.readFileSync(path.join(REPO, "observability", "showcase", "explorer.json"), "utf8"),
);
const NAME = "explorer.0123456789.json";

class FakeNode {
  constructor(doc, tag) {
    this.doc = doc;
    this.tagName = tag;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.className = "";
    this.id = "";
    this.type = "";
    this.own = "";
  }
  get textContent() {
    return this.own + this.children.map((n) => n.textContent).join("");
  }
  set textContent(value) {
    this.children = [];
    this.own = String(value);
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  fire(type, event) {
    (this.listeners[type] || []).forEach((fn) => fn(event || {}));
  }
  focus() {
    this.doc.activeElement = this;
  }
}

const IDS = {
  app: "div",
  "view-title": "h1",
  "view-chat": "section",
  "view-runs": "section",
  "chat-body": "div",
  "runs-body": "div",
  "run-facts": "div",
  "nav-chat": "button",
  "nav-runs": "button",
  menu: "button",
  sessions: "div",
  "tab-chat": "button",
  "tab-evidence": "button",
  evidence: "div",
  "replay-live": "p",
  offline: "p",
  "load-failed": "p",
  theme: "button",
};

function makeDoc(dataName = NAME) {
  const doc = { activeElement: null, created: [], nodes: {}, metas: [] };
  doc.documentElement = new FakeNode(doc, "html");
  for (const [id, tag] of Object.entries(IDS)) doc.nodes[id] = new FakeNode(doc, tag);
  doc.nodes["view-runs"].hidden = true;
  doc.nodes.offline.hidden = true;
  doc.nodes["load-failed"].hidden = true;
  doc.nodes.app.setAttribute("data-tab", "chat");
  doc.nodes.menu.setAttribute("aria-expanded", "false");
  doc.nodes.sessions.setAttribute("data-open", "false");
  doc.nodes["tab-chat"].setAttribute("aria-selected", "true");
  doc.nodes["tab-evidence"].setAttribute("aria-selected", "false");
  if (dataName !== null) {
    const meta = new FakeNode(doc, "meta");
    meta.setAttribute("name", "cerberus-data");
    meta.setAttribute("content", dataName);
    doc.metas.push(meta);
  }
  doc.getElementById = (id) => doc.nodes[id] || null;
  doc.getElementsByName = (name) => doc.metas.filter((m) => m.getAttribute("name") === name);
  doc.createElement = (tag) => {
    const node = new FakeNode(doc, tag);
    doc.created.push(node);
    return node;
  };
  return doc;
}

function makeWin(over = {}) {
  const store = new Map();
  const win = {
    location: { hash: "" },
    listeners: {},
    replaced: [],
    navigator: { onLine: true },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    matchMedia: () => ({ matches: false }),
    timers: [],
    cleared: [],
    setTimeout(fn, ms) {
      this.timers.push({ fn, ms });
      return this.timers.length;
    },
    clearTimeout(id) {
      this.cleared.push(id);
      this.timers[id - 1] = null;
    },
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    fire(type) {
      (this.listeners[type] || []).forEach((fn) => fn({}));
    },
    history: {
      replaceState(_a, _b, url) {
        win.replaced.push(url);
        win.location.hash = url;
      },
    },
    store,
    ...over,
  };
  return win;
}

const okFetch = (body) => async () => ({ status: 200, json: async () => body });

async function boot({ hash = "", data = EXPLORER, winOver, dataName } = {}) {
  const doc = makeDoc(dataName);
  const win = makeWin(winOver);
  win.location.hash = hash;
  const fetchFn = data instanceof Function ? data : okFetch(data);
  const { app, ready } = c.init(doc, win, fetchFn);
  await ready;
  return { doc, win, app };
}

test("parseHash accepts the two routes and refuses everything else", () => {
  assert.deepEqual(c.parseHash("#/chat"), { view: "chat", tab: null, id: null });
  assert.deepEqual(c.parseHash("#/chat/w03"), { view: "chat", tab: null, id: "w03" });
  assert.deepEqual(c.parseHash("#/runs"), { view: "runs", tab: null, id: null });
  assert.deepEqual(c.parseHash("#/runs/launch"), { view: "runs", tab: "launch", id: null });
  assert.deepEqual(c.parseHash("#/runs/e1-replay/w03"), {
    view: "runs",
    tab: "e1-replay",
    id: "w03",
  });
  for (const bad of ["", "#", "#/", "#/nothing", "#/chat/", "#/chat/a/b", "#/runs/", "#/runs/A", "#/runs/a/b/c"]) {
    assert.equal(c.parseHash(bad), null, bad);
  }
  for (const bad of ["#/chat/<img>", "#/chat/javascript:alert(1)", "#/chat/" + "x".repeat(65), "#/runs/a/<img>", "#/runs/javascript:alert(1)", "#/runs/a/" + "x".repeat(65)]) {
    assert.equal(c.parseHash(bad), null, bad);
  }
  assert.equal(c.parseHash(undefined), null);
});

test("an unknown hash goes to chat and does not move the focus on load", async () => {
  const { doc, win } = await boot({ hash: "#/bogus" });
  assert.deepEqual(win.replaced, ["#/chat"]);
  assert.equal(doc.nodes["view-chat"].hidden, false);
  assert.equal(doc.nodes["view-runs"].hidden, true);
  assert.equal(doc.nodes["nav-chat"].getAttribute("aria-current"), "page");
  assert.equal(doc.nodes["nav-runs"].getAttribute("aria-current"), "false");
  assert.equal(doc.nodes["view-title"].textContent, "Chat");
  assert.equal(doc.activeElement, null);
});

test("an empty hash also goes to chat", async () => {
  const { win, doc } = await boot({ hash: "" });
  assert.deepEqual(win.replaced, ["#/chat"]);
  assert.equal(doc.nodes["view-chat"].hidden, false);
});

test("the router sets aria-current, switches views and moves the focus to the heading", async () => {
  const { doc, win } = await boot({ hash: "#/chat" });
  win.location.hash = "#/runs/launch/dl-1";
  win.fire("hashchange");
  assert.equal(doc.nodes["view-chat"].hidden, true);
  assert.equal(doc.nodes["view-runs"].hidden, false);
  assert.equal(doc.nodes["nav-runs"].getAttribute("aria-current"), "page");
  assert.equal(doc.nodes["nav-chat"].getAttribute("aria-current"), "false");
  assert.equal(doc.nodes["view-title"].textContent, "Run explorer");
  assert.equal(doc.activeElement, doc.nodes["view-title"]);
  doc.activeElement = null;
  win.location.hash = "#/chat";
  win.fire("hashchange");
  assert.equal(doc.nodes["view-title"].textContent, "Chat");
  assert.equal(doc.activeElement, doc.nodes["view-title"]);
});

test("a nav button writes the hash and never a URL", async () => {
  const { doc, win } = await boot({ hash: "#/chat" });
  doc.nodes["nav-runs"].fire("click");
  assert.equal(win.location.hash, "#/runs");
  doc.nodes["nav-chat"].fire("click");
  assert.equal(win.location.hash, "#/chat");
});

test("before the data loads the chat says it is loading; after it the chat lists the windows", async () => {
  const doc = makeDoc();
  const win = makeWin();
  win.location.hash = "#/runs";
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { ready } = c.init(doc, win, async () => {
    await gate;
    return { status: 200, json: async () => EXPLORER };
  });
  assert.equal(doc.nodes["chat-body"].textContent, "");
  assert.equal(doc.nodes["runs-body"].textContent, "Not built in this version yet: Run explorer.");
  assert.equal(find(doc.nodes["runs-body"], (n) => n.tagName === "table").length, 0);
  release();
  await ready;
  assert.equal(libButtons(doc).length, 0); // the route is runs: the chat view is built when it opens
  win.location.hash = "#/chat";
  win.fire("hashchange");
  assert.equal(libButtons(doc).length, 8);
  win.location.hash = "#/runs";
  win.fire("hashchange");
  assert.equal(tabButtons(doc).length, 3);
  assert.ok(!doc.nodes["runs-body"].textContent.includes("Not built"));
});

test("the theme button toggles, saves and applies a saved choice", async () => {
  const { doc, win } = await boot({ hash: "#/chat" });
  const html = doc.documentElement;
  assert.equal(html.getAttribute("data-theme"), null);
  doc.nodes.theme.fire("click");
  assert.equal(html.getAttribute("data-theme"), "dark");
  assert.equal(win.store.get(c.THEME_KEY), "dark");
  doc.nodes.theme.fire("click");
  assert.equal(html.getAttribute("data-theme"), "light");

  const again = await boot({ hash: "#/chat", winOver: undefined });
  again.win.store.set(c.THEME_KEY, "dark");
  const third = makeDoc();
  c.init(third, again.win, okFetch(EXPLORER));
  assert.equal(third.documentElement.getAttribute("data-theme"), "dark");
});

test("the theme follows the system when nothing is saved", async () => {
  const { doc } = await boot({ winOver: { matchMedia: () => ({ matches: true }) } });
  doc.nodes.theme.fire("click");
  assert.equal(doc.documentElement.getAttribute("data-theme"), "light");
});

test("a throwing localStorage never breaks the theme button or the page", async () => {
  const boom = () => {
    throw new Error("storage blocked");
  };
  const throwingItems = { localStorage: { getItem: boom, setItem: boom } };
  const { doc } = await boot({ hash: "#/chat", winOver: throwingItems });
  doc.nodes.theme.fire("click");
  assert.equal(doc.documentElement.getAttribute("data-theme"), "dark");
  doc.nodes.theme.fire("click");
  assert.equal(doc.documentElement.getAttribute("data-theme"), "light");

  const noAccess = {};
  Object.defineProperty(noAccess, "localStorage", {
    get() {
      throw new Error("SecurityError");
    },
  });
  assert.equal(c.readTheme(noAccess), null);
  assert.doesNotThrow(() => c.saveTheme(noAccess, "dark"));
  const view = await boot({ hash: "#/runs", winOver: throwingItems });
  assert.equal(view.doc.nodes["view-runs"].hidden, false);
});

test("a saved value that is not light or dark is ignored", () => {
  const win = makeWin();
  win.store.set(c.THEME_KEY, "<script>");
  assert.equal(c.readTheme(win), null);
});

test("the real data file passes the shape check", () => {
  assert.equal(c.dataShapeOk(EXPLORER), true);
});

test("the shape check fails closed", () => {
  const clone = () => JSON.parse(JSON.stringify(EXPLORER));
  const cases = {
    "schema 2": (d) => {
      d.schema_version = 2;
    },
    "no schema": (d) => {
      delete d.schema_version;
    },
    "wrong run label": (d) => {
      d.labels.run = "live run";
    },
    "wrong replay label": (d) => {
      d.labels.replay = "live";
    },
    "wrong persona label": (d) => {
      d.labels.persona = "real";
    },
    "no labels": (d) => {
      delete d.labels;
    },
    "e1 live published": (d) => {
      d.e1_live.published = true;
    },
    "e1 live missing": (d) => {
      delete d.e1_live;
    },
    "e1 live truthy string": (d) => {
      d.e1_live.published = "false";
    },
    "runs not a list": (d) => {
      d.runs = {};
    },
    "no detail": (d) => {
      delete d.detail;
    },
    "replay a list": (d) => {
      d.replay = [];
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const data = clone();
    change(data);
    assert.equal(c.dataShapeOk(data), false, name);
  }
  for (const bad of [null, undefined, [], "text", 7, true]) {
    assert.equal(c.dataShapeOk(bad), false, String(bad));
  }
});

test("only a flat hashed data name is fetched", async () => {
  const bad = [
    "../explorer.0123456789.json",
    "https://evil.example/explorer.0123456789.json",
    "//evil.example/explorer.0123456789.json",
    "/explorer.0123456789.json",
    "explorer.0123456789.json?x=1",
    "explorer.0123456789.json#x",
    "explorer.ABCDEF0123.json",
    "explorer.0123.json",
    "explorer.0123456789.json ",
    "explorer.0123456789.js",
    "javascript:alert(1)",
    "",
  ];
  for (const name of bad) {
    let calls = 0;
    const doc = makeDoc(name);
    const data = await c.loadData(doc, async () => {
      calls += 1;
      return { status: 200, json: async () => EXPLORER };
    });
    assert.equal(data, null, name);
    assert.equal(calls, 0, name);
  }
  const noMeta = makeDoc(null);
  assert.equal(await c.loadData(noMeta, okFetch(EXPLORER)), null);
  const good = makeDoc(NAME);
  const urls = [];
  const data = await c.loadData(good, async (url, options) => {
    urls.push([url, options]);
    return { status: 200, json: async () => EXPLORER };
  });
  assert.deepEqual(data, EXPLORER);
  assert.deepEqual(urls, [[NAME, { credentials: "same-origin" }]]);
});

test("a failed load shows the banner and the shell stays usable", async () => {
  const failures = {
    "network error": async () => {
      throw new Error("offline");
    },
    "status 404": async () => ({ status: 404, json: async () => EXPLORER }),
    "status 403": async () => ({ status: 403, json: async () => EXPLORER }),
    "bad json": async () => ({
      status: 200,
      json: async () => {
        throw new SyntaxError("bad");
      },
    }),
    "bad shape": async () => ({ status: 200, json: async () => ({ schema_version: 1 }) }),
    "null body": async () => ({ status: 200, json: async () => null }),
  };
  for (const [name, fetchFn] of Object.entries(failures)) {
    const { doc, win } = await boot({ hash: "#/chat", data: fetchFn });
    assert.equal(doc.nodes["load-failed"].hidden, false, name);
    win.location.hash = "#/runs";
    win.fire("hashchange");
    assert.equal(doc.nodes["view-runs"].hidden, false, name);
    assert.ok(!doc.nodes["runs-body"].textContent.includes("recorded runs are loaded"), name);
    doc.nodes.theme.fire("click");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "dark", name);
  }
  const good = await boot({ hash: "#/chat" });
  assert.equal(good.doc.nodes["load-failed"].hidden, true);
});

test("hostile strings are rendered only as text", async () => {
  const hostile = [
    "<img src=x onerror=alert(1)>",
    "javascript:alert(1)",
    "</script><script>alert(1)</script>",
    "A".repeat(10000),
  ];
  const doc = makeDoc();
  for (const text of hostile) {
    const node = c.el(doc, "p", "empty", text);
    assert.equal(node.textContent, text);
    assert.equal(node.children.length, 0);
    assert.deepEqual(node.attrs, {});
  }
  const data = JSON.parse(JSON.stringify(EXPLORER));
  data.runs = hostile.map((h) => ({ id: h, name: h, note: h }));
  const shell = await boot({ hash: "#/runs", data });
  assert.equal(shell.doc.nodes["load-failed"].hidden, true);
  // Rows without a group are not rows: the table is replaced by one line, and nothing is echoed.
  assert.ok(shell.doc.nodes["runs-body"].textContent.includes("No runs in this group."));
  for (const node of shell.doc.created) {
    assert.ok(ALLOWED_TAGS.has(node.tagName), node.tagName);
    assert.equal(node.own !== "" && node.children.length > 0, false);
    for (const h of hostile) assert.ok(!node.textContent.includes(h));
  }
  // A hostile label in the data is a failed load, not output.
  const bad = JSON.parse(JSON.stringify(EXPLORER));
  bad.labels.run = hostile[0];
  const refused = await boot({ hash: "#/chat", data: bad });
  assert.equal(refused.doc.nodes["load-failed"].hidden, false);
  // A hostile hash is not a route.
  for (const h of hostile) assert.equal(c.parseHash("#/runs/x/" + h), null);
});

test("el writes numbers and null as text without markup", () => {
  const doc = makeDoc();
  assert.equal(c.el(doc, "p", null, 0).textContent, "0");
  assert.equal(c.el(doc, "p").textContent, "");
  assert.equal(c.el(doc, "p", "x", "y").className, "x");
});

test("the phone menu toggles aria-expanded and the open flag", async () => {
  const { doc } = await boot({ hash: "#/chat" });
  assert.equal(doc.documentElement.getAttribute("data-js"), "1");
  doc.nodes.menu.fire("click");
  assert.equal(doc.nodes.menu.getAttribute("aria-expanded"), "true");
  assert.equal(doc.nodes.sessions.getAttribute("data-open"), "true");
  doc.nodes.menu.fire("click");
  assert.equal(doc.nodes.menu.getAttribute("aria-expanded"), "false");
  assert.equal(doc.nodes.sessions.getAttribute("data-open"), "false");
});

test("the phone tabs select, and the arrow keys and Home and End move between them", async () => {
  const { doc, app } = await boot({ hash: "#/chat" });
  doc.nodes["tab-evidence"].fire("click");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "evidence");
  assert.equal(doc.nodes["tab-evidence"].getAttribute("aria-selected"), "true");
  assert.equal(doc.nodes["tab-chat"].getAttribute("aria-selected"), "false");
  assert.equal(doc.nodes["tab-evidence"].getAttribute("tabindex"), "0");
  assert.equal(doc.nodes["tab-chat"].getAttribute("tabindex"), "-1");
  let prevented = 0;
  const press = (key) => c.onTabKey(app, { key, preventDefault: () => (prevented += 1) });
  press("ArrowRight");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "chat");
  assert.equal(doc.activeElement, doc.nodes["tab-chat"]);
  press("End");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "evidence");
  press("ArrowLeft");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "chat");
  press("ArrowLeft");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "evidence");
  press("Home");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "chat");
  const before = prevented;
  press("a");
  assert.equal(prevented, before);
});

test("the offline banner follows the online and offline events", async () => {
  const { doc, win } = await boot({ winOver: { navigator: { onLine: false } } });
  assert.equal(doc.nodes.offline.hidden, false);
  win.fire("online");
  assert.equal(doc.nodes.offline.hidden, true);
  win.fire("offline");
  assert.equal(doc.nodes.offline.hidden, false);
  const online = await boot({});
  assert.equal(online.doc.nodes.offline.hidden, true);
});

// ---- The run explorer (plan 19.1b PR2) ----

const ALLOWED_TAGS = new Set([
  "p", "span", "div", "table", "caption", "thead", "tbody", "tr", "th", "td", "button",
  "h2", "h3", "h4", "dl", "dt", "dd", "ul", "li",
]);
const ALLOWED_CLASSES = new Set([
  "clip", "pill", "empty", "note", "source", "tabbar", "tabbtn", "tablewrap", "runs-table",
  "rowbtn", "sel", "runtitle", "facts", "checks", "steps", "btn", "st-ok", "st-warn", "st-bad",
  "st-neutral", "subtitle", "controls", "thread", "msg", "ask", "answer", "stopped", "label",
  "toolcard", "toolhead", "toolname", "toolbody", "dim", "numbers", "lib", "libbtn", "chip",
  "unsupported", "hit",
]);
const ALLOWED_ATTRS = new Set([
  "scope", "role", "aria-label", "tabindex", "aria-current", "aria-expanded", "aria-controls",
  "aria-pressed",
]);
const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "javascript:alert(1)",
  "</script><script>alert(1)</script>",
  "A".repeat(10000),
];
const PHONE = { matchMedia: (q) => ({ matches: q.includes("max-width: 600px") }) };

function walk(node, fn) {
  fn(node);
  node.children.forEach((child) => walk(child, fn));
}
function find(root, pred) {
  const out = [];
  walk(root, (n) => {
    if (pred(n)) out.push(n);
  });
  return out;
}
const hasClass = (n, name) => n.className.split(" ").includes(name);
const runsBody = (doc) => doc.nodes["runs-body"];
const tabButtons = (doc) => find(runsBody(doc), (n) => n.tagName === "button" && hasClass(n, "tabbtn"));
const rowButtons = (doc) => find(runsBody(doc), (n) => n.tagName === "button" && hasClass(n, "rowbtn"));
const bodyRows = (doc) => find(runsBody(doc), (n) => n.tagName === "tbody").flatMap((t) => t.children);
const headers = (doc) =>
  find(runsBody(doc), (n) => n.tagName === "th" && n.getAttribute("scope") === "col").map((n) => n.textContent);
const activeTab = (doc) =>
  tabButtons(doc).filter((b) => b.getAttribute("aria-current") === "page").map((b) => b.textContent);
const facts = (doc) => doc.nodes["run-facts"];
const chatBody = (doc) => doc.nodes["chat-body"];
const libButtons = (doc) => find(chatBody(doc), (n) => n.tagName === "button" && hasClass(n, "libbtn"));
const clone = () => JSON.parse(JSON.stringify(EXPLORER));
const scaleIds = EXPLORER.runs.filter((r) => r.family === "scale").map((r) => r.id);
const launchIds = EXPLORER.runs.filter((r) => r.family === "launch").map((r) => r.id);
const nE1 = EXPLORER.replay.windows.length;

test("the router picks the group: none, a tab, a tab and an id, an unknown tab, an unknown id", async () => {
  const none = await boot({ hash: "#/runs" });
  assert.deepEqual(activeTab(none.doc), [`Scale runs (${scaleIds.length})`]);
  assert.equal(bodyRows(none.doc).length, scaleIds.length);
  assert.equal(facts(none.doc).textContent, "Select a run in the table to see its facts.");
  assert.deepEqual(none.win.replaced, []);

  const scale = await boot({ hash: "#/runs/scale" });
  assert.equal(bodyRows(scale.doc).length, scaleIds.length);
  const launch = await boot({ hash: "#/runs/launch" });
  assert.deepEqual(activeTab(launch.doc), [`Launch Day (${launchIds.length})`]);
  assert.equal(bodyRows(launch.doc).length, launchIds.length);
  const e1 = await boot({ hash: "#/runs/e1/w01" });
  assert.deepEqual(activeTab(e1.doc), [`E1 replay (${nE1})`]);
  assert.equal(bodyRows(e1.doc).length, nE1);
  assert.equal(find(facts(e1.doc), (n) => n.tagName === "h3")[0].textContent, "w01");

  // An unknown tab shows scale. The hash is not rewritten and the bad value is not echoed.
  const bad = await boot({ hash: "#/runs/nonsense-tab" });
  assert.deepEqual(activeTab(bad.doc), [`Scale runs (${scaleIds.length})`]);
  assert.deepEqual(bad.win.replaced, []);
  assert.equal(bad.win.location.hash, "#/runs/nonsense-tab");
  assert.ok(!runsBody(bad.doc).textContent.includes("nonsense"));

  // An unknown id shows the table and a fixed line. The id is never printed.
  const lost = await boot({ hash: "#/runs/scale/no-such-run" });
  assert.equal(bodyRows(lost.doc).length, scaleIds.length);
  assert.equal(facts(lost.doc).textContent, "That run is not in this group.");
  assert.ok(!lost.doc.created.some((n) => n.textContent.includes("no-such-run")));
  assert.equal(find(runsBody(lost.doc), (n) => n.getAttribute("aria-current") === "true").length, 0);

  // An id of the other group is not in this group.
  const cross = await boot({ hash: `#/runs/launch/${scaleIds[0]}` });
  assert.equal(facts(cross.doc).textContent, "That run is not in this group.");

  // A hostile id is not a route at all: parseHash refuses it and the shell goes to chat.
  const hostile = await boot({ hash: "#/runs/scale/<img src=x onerror=alert(1)>" });
  assert.equal(hostile.doc.nodes["view-chat"].hidden, false);
  assert.deepEqual(hostile.win.replaced, ["#/chat"]);
});

test("each group has its own columns", async () => {
  const scale = await boot({ hash: "#/runs/scale" });
  assert.deepEqual(headers(scale.doc), [
    "Run", "Kind", "Status", "Start (UTC)", "Events", "Run time", "Events per second", "Cost", "Data checks",
  ]);
  const launch = await boot({ hash: "#/runs/launch" });
  assert.deepEqual(headers(launch.doc), [
    "Run", "Kind", "Status", "Start (UTC)", "End (UTC)", "Events", "Data checks",
  ]);
  const e1 = await boot({ hash: "#/runs/e1" });
  assert.deepEqual(headers(e1.doc), [
    "Window", "From (UTC)", "To (UTC)", "Truth", "Outcome", "Finding", "Reported issuer", "Steps",
  ]);
  // Launch runs carry no run time or cost in the record, and the page says so.
  assert.ok(runsBody(launch.doc).textContent.includes("Launch runs have no end time, run time or cost in the record."));
  assert.ok(!runsBody(scale.doc).textContent.includes("Launch runs have no end time"));
  for (const b of [scale, launch, e1]) {
    assert.ok(runsBody(b.doc).textContent.includes("Values are as recorded. A dash means not recorded."));
  }
});

test("the table markup is the plain table the card asks for", async () => {
  const { doc } = await boot({ hash: "#/runs/scale" });
  const [wrap] = find(runsBody(doc), (n) => hasClass(n, "tablewrap"));
  assert.equal(wrap.getAttribute("tabindex"), "0");
  assert.equal(wrap.getAttribute("role"), "region");
  assert.equal(wrap.getAttribute("aria-label"), "Scale runs table");
  const [caption] = find(wrap, (n) => n.tagName === "caption");
  assert.ok(caption.textContent.length > 10);
  const firstRow = bodyRows(doc)[0];
  assert.equal(firstRow.children[0].tagName, "th");
  assert.equal(firstRow.children[0].getAttribute("scope"), "row");
  assert.equal(firstRow.children[1].tagName, "td");
  assert.equal(find(runsBody(doc), (n) => hasClass(n, "tabbar"))[0].getAttribute("role"), "group");
  assert.equal(find(runsBody(doc), (n) => hasClass(n, "tabbar"))[0].getAttribute("aria-label"), "Run groups");
  const pills = find(runsBody(doc), (n) => n.tagName === "p" && hasClass(n, "pill"));
  assert.equal(pills[0].textContent, "Recorded run of synthetic data");
  const e1 = await boot({ hash: "#/runs/e1" });
  const e1Text = runsBody(e1.doc).textContent;
  assert.ok(e1Text.includes("Synthetic"));
  assert.ok(e1Text.includes("Replay of a frozen synthetic sample, no model call"));
  assert.ok(e1Text.includes(EXPLORER.replay.source_label));
});

test("a recorded value shows as text, a missing one as a dash", async () => {
  const { doc } = await boot({ hash: "#/runs/launch" });
  const rows = bodyRows(doc);
  const row = rows.find((r) => r.children[0].textContent === "dl-100000000-20261128t115822z");
  const cells = row.children.map((n) => n.textContent);
  assert.deepEqual(cells.slice(1), ["Launch exercise", "Failed", "2026-11-28 11:58 UTC", "-", "100,000,000", "Passed"]);
  const status = row.children[2].children[0];
  assert.equal(status.className, "pill st-bad");
});

test("a click on a row writes one checked hash, then the facts show and the focus lands on the row", async () => {
  const { doc, win } = await boot({ hash: "#/runs/scale" });
  const id = scaleIds[0];
  const btn = rowButtons(doc).find((b) => b.textContent === id);
  btn.fire("click");
  assert.equal(win.location.hash, `#/runs/scale/${id}`);
  win.fire("hashchange");
  const picked = rowButtons(doc).find((b) => b.textContent === id);
  assert.notEqual(picked, btn); // the table was rebuilt
  assert.equal(picked.getAttribute("aria-current"), "true");
  assert.equal(doc.activeElement, picked);
  assert.equal(find(runsBody(doc), (n) => n.tagName === "tr" && hasClass(n, "sel")).length, 1);
  assert.equal(find(facts(doc), (n) => n.tagName === "h3")[0].textContent, id);
  const detail = EXPLORER.detail[id];
  const pass = detail.checks.filter((k) => k.status === "pass").length;
  const warn = detail.checks.filter((k) => k.status === "warn").length;
  const fail = detail.checks.filter((k) => k.status === "fail").length;
  assert.ok(facts(doc).textContent.includes(`${detail.checks.length} checks: ${pass} pass, ${warn} warn, ${fail} fail`));
  assert.equal(find(facts(doc), (n) => n.tagName === "dt").length, 2 + detail.facts.length);
  assert.ok(find(facts(doc), (n) => n.tagName === "h4").map((n) => n.textContent).includes("Checks"));
  // The title heading did not take the focus: a change inside runs moves it to the row.
  assert.notEqual(doc.activeElement, doc.nodes["view-title"]);
});

test("a click on a tab writes the tab hash and the focus lands on the new tab button", async () => {
  const { doc, win } = await boot({ hash: "#/runs/scale/" + scaleIds[1] });
  tabButtons(doc)[1].fire("click");
  assert.equal(win.location.hash, "#/runs/launch");
  win.fire("hashchange");
  assert.deepEqual(activeTab(doc), [`Launch Day (${launchIds.length})`]);
  assert.equal(doc.activeElement, tabButtons(doc)[1]);
  assert.equal(facts(doc).textContent, "Select a run in the table to see its facts.");
  tabButtons(doc)[2].fire("click");
  assert.equal(win.location.hash, "#/runs/e1");
  win.fire("hashchange");
  assert.equal(doc.activeElement, tabButtons(doc)[2]);
});

test("a view change moves the focus to the heading and the data load moves nothing", async () => {
  const { doc, win } = await boot({ hash: "#/chat" });
  assert.equal(doc.activeElement, null);
  win.location.hash = "#/runs/launch";
  win.fire("hashchange");
  assert.equal(doc.activeElement, doc.nodes["view-title"]);
  win.location.hash = "#/runs/launch/" + launchIds[0];
  win.fire("hashchange");
  assert.equal(doc.activeElement, rowButtons(doc).find((b) => b.textContent === launchIds[0]));
  win.location.hash = "#/chat";
  win.fire("hashchange");
  assert.equal(doc.activeElement, doc.nodes["view-title"]);
  const direct = await boot({ hash: "#/runs/e1/w02" });
  assert.equal(direct.doc.activeElement, null);
});

test("a selected row is rebuilt by id, never reused", async () => {
  const { doc, win } = await boot({ hash: "#/runs/scale/" + scaleIds[0] });
  const before = rowButtons(doc).find((b) => b.getAttribute("aria-current") === "true");
  win.location.hash = "#/runs/scale/" + scaleIds[1];
  win.fire("hashchange");
  const now = rowButtons(doc).filter((b) => b.getAttribute("aria-current") === "true");
  assert.equal(now.length, 1);
  assert.equal(now[0].textContent, scaleIds[1]);
  assert.notEqual(now[0], before);
  assert.equal(doc.activeElement, now[0]);
});

test("on a phone a row click opens the evidence tab and the runs tab is named Runs", async () => {
  const { doc, win } = await boot({ hash: "#/chat", winOver: PHONE });
  assert.equal(doc.nodes["tab-chat"].textContent, "Conversation");
  win.location.hash = "#/runs/scale";
  win.fire("hashchange");
  assert.equal(doc.nodes["tab-chat"].textContent, "Runs");
  rowButtons(doc)[0].fire("click");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "evidence");
  assert.equal(doc.nodes["tab-evidence"].getAttribute("aria-selected"), "true");
  win.location.hash = "#/chat";
  win.fire("hashchange");
  assert.equal(doc.nodes["tab-chat"].textContent, "Conversation");
  // On a wide screen a row click leaves the tab row alone.
  const wide = await boot({ hash: "#/runs/scale" });
  rowButtons(wide.doc)[0].fire("click");
  assert.equal(wide.doc.nodes.app.getAttribute("data-tab"), "chat");
});

test("goRuns writes only a fixed tab and an id that passes ID_RE and is in the data", async () => {
  const { app, win } = await boot({ hash: "#/runs/scale" });
  win.location = { writes: [], set hash(v) { this.writes.push(v); }, get hash() { return "#/runs/scale"; } };
  const refused = [
    ["bogus", null], ["javascript:alert(1)", null], [undefined, null], ["scale", "nope"],
    ["scale", "<img src=x onerror=alert(1)>"], ["scale", "a/b"], ["scale", "x".repeat(65)],
    ["scale", launchIds[0]], ["launch", scaleIds[0]], ["scale", 5], ["scale", ""],
  ];
  for (const [tab, id] of refused) assert.equal(c.goRuns(app, tab, id), false, `${tab} ${id}`);
  assert.deepEqual(win.location.writes, []);
  assert.equal(c.goRuns(app, "scale", scaleIds[0]), true);
  assert.equal(c.goRuns(app, "e1", null), true);
  assert.deepEqual(win.location.writes, [`#/runs/scale/${scaleIds[0]}`, "#/runs/e1"]);
});

test("E1: the window facts, the truth, the steps and an enabled Open replay", async () => {
  const { doc } = await boot({ hash: "#/runs/e1/w04" });
  const text = facts(doc).textContent;
  assert.ok(text.includes("Stopped (input cap)"));
  assert.ok(text.includes("No answer"));
  const buttons = find(facts(doc), (n) => n.tagName === "button");
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].id, "open-replay");
  assert.equal(buttons[0].disabled, false);
  assert.equal(buttons[0].textContent, "Open replay");
  assert.equal(buttons[0].listeners.click.length, 1);
  assert.ok(!text.includes("not built"));
  const win4 = EXPLORER.replay.windows.find((w) => w.id === "w04");
  assert.ok(text.includes(win4.steps[0].tool));
  assert.ok(text.includes(win4.steps[0].args_summary));
  const rows = bodyRows(doc);
  const w01 = rows.find((r) => r.children[0].textContent === "w01").children.map((n) => n.textContent);
  assert.deepEqual(w01.slice(1), [
    "2026-11-26 12:00 UTC", "2026-11-26 16:00 UTC", "p07, amount_burst, medium", "Answered", "Finding", "p07", "2",
  ]);
  const w02 = rows.find((r) => r.children[0].textContent === "w02").children.map((n) => n.textContent);
  assert.equal(w02[5], "No finding");
  const w04 = rows.find((r) => r.children[0].textContent === "w04").children.map((n) => n.textContent);
  assert.deepEqual([w04[4], w04[5], w04[6]], ["Stopped (input cap)", "No answer", "-"]);
  // The scale and launch facts have no Open replay button.
  const scale = await boot({ hash: "#/runs/scale/" + scaleIds[0] });
  assert.equal(find(facts(scale.doc), (n) => n.tagName === "button").length, 0);
});

test("the truth column counts further truth entries", () => {
  const win = { truth: [{ issuer: "p01", type: "a", grade: "high" }, { issuer: "p02" }, { issuer: "p03" }] };
  assert.equal(c.truthText(win), "p01, a, high +2 more");
  assert.equal(c.truthText({ truth: [] }), "Not recorded");
  assert.equal(c.truthText({}), "Not recorded");
  assert.equal(c.truthText({ truth: [{ issuer: "p06", kind: "clean", type: null, grade: null }] }), "p06, clean");
});

test("the source line names a path only if generated_from lists it", async () => {
  const id = scaleIds[0];
  const listed = await boot({ hash: "#/runs/scale/" + id });
  const entry = EXPLORER.generated_from.find((g) => g.path === `observability/scale/runs/${id}.json`);
  const line = find(facts(listed.doc), (n) => hasClass(n, "source"))[0].textContent;
  assert.equal(
    line,
    `Source: ${entry.path} (sha ${entry.sha.slice(0, 7)}). Recorded run of synthetic data. Illustrative values / synthetic.`,
  );
  const data = clone();
  data.generated_from = data.generated_from.filter((g) => g.path !== entry.path);
  const unlisted = await boot({ hash: "#/runs/scale/" + id, data });
  const none = find(facts(unlisted.doc), (n) => hasClass(n, "source"))[0].textContent;
  assert.equal(none, "Source: not listed. Recorded run of synthetic data. Illustrative values / synthetic.");
  const launch = await boot({ hash: "#/runs/launch/" + launchIds[0] });
  assert.ok(find(facts(launch.doc), (n) => hasClass(n, "source"))[0].textContent.includes("/run.json (sha "));
  const e1 = await boot({ hash: "#/runs/e1/w03" });
  assert.ok(find(facts(e1.doc), (n) => hasClass(n, "source"))[0].textContent.startsWith("Source: agents/triage/frozen/records/w03.json (sha "));
  // A sha that is not hex is left out, never printed.
  const odd = clone();
  odd.generated_from.find((g) => g.path === entry.path).sha = HOSTILE[0];
  const shown = await boot({ hash: "#/runs/scale/" + id, data: odd });
  const text = find(shown.doc.nodes["run-facts"], (n) => hasClass(n, "source"))[0].textContent;
  assert.ok(text.startsWith(`Source: ${entry.path}.`) && !text.includes("<img"));
});

test("an empty group says so and shows no table", async () => {
  const data = clone();
  data.runs = data.runs.filter((r) => r.family !== "launch");
  const { doc } = await boot({ hash: "#/runs/launch", data });
  assert.ok(runsBody(doc).textContent.includes("No runs in this group."));
  assert.equal(find(runsBody(doc), (n) => n.tagName === "table").length, 0);
  assert.deepEqual(activeTab(doc), ["Launch Day (0)"]);
  const none = clone();
  none.replay.windows = [];
  const e1 = await boot({ hash: "#/runs/e1/w01", data: none });
  assert.ok(runsBody(e1.doc).textContent.includes("No runs in this group."));
  assert.equal(facts(e1.doc).textContent, "That run is not in this group.");
});

test("a failed load shows one line and no table", async () => {
  const { doc } = await boot({
    hash: "#/runs/scale",
    data: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(runsBody(doc).textContent, "The run data did not load.");
  assert.equal(find(runsBody(doc), (n) => n.tagName === "table").length, 0);
  assert.equal(tabButtons(doc).length, 0);
  assert.equal(doc.nodes["load-failed"].hidden, false);
});

test("number and time formats are fixed and tolerate bad values", () => {
  assert.equal(c.fmtInt(0), "0");
  assert.equal(c.fmtInt(999), "999");
  assert.equal(c.fmtInt(1000), "1,000");
  assert.equal(c.fmtInt(100001897), "100,001,897");
  assert.equal(c.fmtInt(-1234567), "-1,234,567");
  assert.equal(c.fmtInt(1e21), "1,000,000,000,000,000,000,000");
  assert.match(c.fmtInt(Number.MAX_VALUE), /^179,769,313,486,231,570/);
  assert.ok(!c.fmtInt(Number.MAX_VALUE).includes("e"));
  for (const bad of [null, undefined, NaN, Infinity, -Infinity, "12", {}, [], true]) {
    assert.equal(c.fmtInt(bad), "Not recorded", String(bad));
    assert.equal(c.fmtDuration(bad), "Not recorded", String(bad));
    assert.equal(c.fmtUsd(bad, true), "Not recorded", String(bad));
    assert.equal(c.fmtGb(bad), "Not recorded", String(bad));
  }
  assert.equal(c.fmtDuration(0), "0.0 s");
  assert.equal(c.fmtDuration(1.14), "1.1 s");
  assert.equal(c.fmtDuration(59.96), "1 min 0 s");
  assert.equal(c.fmtDuration(618.3), "10 min 18 s");
  assert.equal(c.fmtDuration(3599.6), "1 h 0 min");
  assert.equal(c.fmtDuration(7384), "2 h 3 min");
  assert.equal(c.fmtDuration(-5), "Not recorded");
  assert.ok(c.fmtDuration(1e300).endsWith(" h 0 min") || c.fmtDuration(1e300).includes(" h "));
  assert.ok(!c.fmtDuration(1e300).includes("e+"));
  assert.equal(c.fmtUsd(0.5176, false), "$0.5176");
  assert.equal(c.fmtUsd(0.5, null), "$0.5000");
  assert.equal(c.fmtUsd(12.3, true), "$12.3000 (estimated)");
  assert.equal(c.fmtUsd(1234.5, false), "$1,234.5000");
  assert.equal(c.fmtGb(0.436038), "0.44 GB");
  assert.equal(c.fmtTime("2026-11-28T11:58:22Z"), "2026-11-28 11:58 UTC");
  assert.equal(c.fmtTime("2026-11-26T12:00Z"), "2026-11-26 12:00 UTC");
  assert.equal(c.fmtTime("yesterday"), "yesterday");
  assert.equal(c.fmtTime("2026-11-28T11:58:22+01:00"), "2026-11-28T11:58:22+01:00");
  for (const bad of [null, undefined, NaN, 5, {}, ""]) assert.equal(c.fmtTime(bad), "Not recorded");
  assert.equal(c.fmtText(HOSTILE[0]), HOSTILE[0]);
  assert.equal(c.fmtText(7), "Not recorded");
});

test("a fact shows its unit in words", () => {
  assert.equal(c.fmtFact(100001897, "events"), "100,001,897 events");
  assert.equal(c.fmtFact(116409, "events per second"), "116,409 events per second");
  assert.equal(c.fmtFact(0.5176, "usd"), "$0.5176");
  assert.equal(c.fmtFact(0.0052, "usd per million events"), "$0.0052 per million events");
  assert.equal(c.fmtFact(859.1, "seconds"), "14 min 19 s");
  assert.equal(c.fmtFact(0.436038, "gb"), "0.44 GB");
  assert.equal(c.fmtFact(3, "count"), "3");
  assert.equal(c.fmtFact(0, "code"), "0");
  assert.equal(c.fmtFact(105, "requests"), "105 requests");
  assert.equal(c.fmtFact(60, "minutes"), "60 minutes");
  assert.equal(c.fmtFact("yes", null), "yes");
  assert.equal(c.fmtFact(5, "no-such-unit"), "5");
  for (const bad of [null, undefined, NaN, true, {}, []]) assert.equal(c.fmtFact(bad, "events"), "Not recorded");
});

test("the status words come from a fixed map and an unknown status keeps its text as neutral", () => {
  const want = {
    SUCCEEDED: ["Succeeded", "st-ok"],
    FAILED: ["Failed", "st-bad"],
    COMPLETE: ["Complete", "st-ok"],
    INCOMPLETE: ["Incomplete", "st-warn"],
    RECORDED: ["Recorded", "st-neutral"],
  };
  for (const [key, [text, cls]] of Object.entries(want)) {
    assert.deepEqual(c.statusInfo(key), { text, cls });
  }
  for (const odd of ["MYSTERY", HOSTILE[0], "constructor", "__proto__", "toString", "", null, 5]) {
    const info = c.statusInfo(odd);
    assert.equal(info.cls, "st-neutral", String(odd));
    assert.equal(info.text, typeof odd === "string" && odd !== "" ? odd : "Not recorded");
  }
  assert.equal(c.kindText("launch_exercise"), "Launch exercise");
  assert.equal(c.kindText("scenario_a"), "Scenario A");
  assert.equal(c.kindText("scenario_bcd"), "Scenarios B, C, D");
  assert.equal(c.kindText("demo"), "Demo");
  assert.equal(c.kindText("new_kind"), "new_kind");
  assert.equal(c.kindText("constructor"), "constructor");
  assert.equal(c.kindText(undefined), "Not recorded");
});

test("the data-check cell and the E1 outcome words", () => {
  assert.equal(c.dqText({ passed: true, errors: 0, warnings: 0 }), "Passed");
  assert.equal(c.dqText({ passed: true, errors: 0, warnings: 1 }), "Passed, 1 warning");
  assert.equal(c.dqText({ passed: true, errors: 0, warnings: 3 }), "Passed, 3 warnings");
  assert.equal(c.dqText({ passed: false, errors: 2, warnings: 0 }), "Failed, 2 errors");
  assert.equal(c.dqText({ passed: false, errors: 1 }), "Failed, 1 error");
  assert.equal(c.dqText({ passed: false }), "Failed");
  for (const bad of [null, undefined, {}, { passed: null }, { passed: "true" }, [], 4]) {
    assert.equal(c.dqText(bad), "Not recorded");
  }
  assert.deepEqual(c.outcomeInfo({ status: "answered" }), { text: "Answered", cls: "st-ok" });
  assert.equal(c.outcomeInfo({ status: "stopped", stop_reason: "input_cap" }).text, "Stopped (input cap)");
  assert.equal(c.outcomeInfo({ status: "stopped", stop_reason: "other" }).text, "Stopped");
  assert.equal(c.outcomeInfo({ status: "stopped", stop_reason: HOSTILE[0] }).text, "Stopped");
  assert.equal(c.outcomeInfo({ status: "weird" }).cls, "st-neutral");
  assert.equal(c.findingText({ answer: { finding: true } }), "Finding");
  assert.equal(c.findingText({ answer: { finding: false } }), "No finding");
  assert.equal(c.findingText({ answer: null }), "No answer");
});

function hostileData() {
  const data = clone();
  const base = data.runs.find((r) => r.family === "scale");
  const detailBase = data.detail[base.id];
  const make = (id, h) => ({
    ...base, id, kind: h, status: h, start: h, end: h, family: "scale",
    steps: [{ state: h, seconds: h }], detail_ref: id, dq: { passed: h, errors: h, warnings: h },
    size_events: h, run_seconds: h, events_per_second: h, cost_usd: h,
  });
  HOSTILE.forEach((h, i) => {
    data.runs.push(make(h, h)); // hostile id: no button
    data.runs.push(make(`hx-${i}`, h)); // valid id, hostile everything else
    data.detail[`hx-${i}`] = {
      facts: [{ label: h, value: h, unit: h }, { label: h, value: 5, unit: h }],
      checks: [{ name: h, status: h }],
    };
  });
  data.detail["hx-0"].facts.push(...detailBase.facts);
  const win = EXPLORER.replay.windows[0];
  HOSTILE.forEach((h, i) => {
    data.replay.windows.push({
      ...win, id: i === 0 ? h : `wx-${i}`, from: h, to: h, status: h, stop_reason: h,
      truth: [{ issuer: h, type: h, grade: h, kind: h }],
      answer: { finding: true, issuer: h, type: h, note: h },
      steps: [{ tool: h, args_summary: h, result_summary: { row_count: h } }],
    });
  });
  data.replay.source_label = HOSTILE[0];
  data.generated_from.push({ path: HOSTILE[1], sha: HOSTILE[2] });
  return data;
}

test("hostile data is only text: no data attribute, no data class, no markup, no hostile hash", async () => {
  const data = hostileData();
  const sets = [];
  for (const hash of ["#/runs/scale/hx-0", "#/runs/scale/hx-3", "#/runs/e1/wx-1", "#/runs/scale", "#/runs/e1"]) {
    const { doc, win, app } = await boot({ hash, data });
    const writes = [];
    win.location = { set hash(v) { writes.push(v); }, get hash() { return hash; } };
    for (const node of doc.created) {
      assert.ok(ALLOWED_TAGS.has(node.tagName), node.tagName);
      for (const name of Object.keys(node.attrs)) assert.ok(ALLOWED_ATTRS.has(name), name);
      for (const value of Object.values(node.attrs)) {
        for (const h of HOSTILE) assert.ok(!value.includes(h.slice(0, 20)), value.slice(0, 40));
      }
      for (const word of node.className.split(" ").filter(Boolean)) assert.ok(ALLOWED_CLASSES.has(word), word);
      assert.equal(node.own !== "" && node.children.length > 0, false);
      assert.ok(node.id === "" || node.id === "open-replay" || /^tool-body-\d$/.test(node.id));
      assert.ok(node.type === "" || node.type === "button");
    }
    // A hostile id is plain text and has no button; every button id passes the id pattern.
    for (const b of rowButtons(doc)) assert.ok(c.ID_RE.test(b.textContent), b.textContent);
    const plain = find(runsBody(doc), (n) => n.tagName === "th" && n.getAttribute("scope") === "row")
      .filter((th) => th.children[0].tagName === "span");
    if (hash === "#/runs/scale") assert.equal(plain.length, HOSTILE.length);
    for (const h of HOSTILE) assert.equal(c.goRuns(app, "scale", h), false);
    assert.equal(c.goRuns(app, "scale", "hx-0"), true);
    rowButtons(doc).forEach((b) => b.fire("click"));
    for (const w of writes) assert.match(w, /^#\/runs\/(scale|launch|e1)(\/[A-Za-z0-9._-]{1,64})?$/);
    sets.push(writes.length);
  }
  assert.ok(sets.every((n) => n > 0));
});

test("hostile text shows as the same text and is clipped by style, not cut by the script", async () => {
  const data = hostileData();
  const { doc } = await boot({ hash: "#/runs/scale/hx-0", data });
  const all = doc.created.map((n) => n.own);
  for (const h of HOSTILE) assert.ok(all.includes(h), h.slice(0, 20));
  const title = find(facts(doc), (n) => n.tagName === "h3")[0];
  assert.equal(title.textContent, "hx-0");
  // The hostile status keeps its text as a neutral pill, never as a class.
  const pill = find(facts(doc), (n) => n.tagName === "span" && hasClass(n, "pill"))[0];
  assert.equal(pill.className, "pill st-neutral");
  assert.equal(pill.textContent, HOSTILE[0]);
  const e1 = await boot({ hash: "#/runs/e1/wx-1", data });
  // The hostile window id wx-1 passes the id pattern, so its button works.
  assert.ok(find(e1.doc.nodes["run-facts"], (n) => n.tagName === "button").every((b) => !b.disabled));
});

test("every id the script reads is in the shell and the script exports its pure functions", () => {
  for (const name of ["fmtInt", "fmtDuration", "fmtUsd", "fmtGb", "fmtTime", "fmtFact", "statusInfo", "kindText", "dqText"]) {
    assert.equal(typeof c[name], "function", name);
  }
  assert.deepEqual(c.TABS, ["scale", "launch", "e1"]);
  assert.equal(c.RUN_FACTS_EMPTY, "Select a run in the table to see its facts.");
});

// ---- The replay player (plan 19.1b PR3) ----

const ctl = (doc, text) => find(chatBody(doc), (n) => n.tagName === "button" && n.textContent === text)[0];
const thread = (doc) => find(chatBody(doc), (n) => hasClass(n, "thread"))[0];
const kinds = (doc) => thread(doc).children.map((n) => n.className);
const live = (doc) => doc.nodes["replay-live"].textContent;
const evidence = (doc) => doc.nodes.evidence;
const chips = (doc) => find(chatBody(doc), (n) => n.tagName === "button" && hasClass(n, "chip"));
const toolHeads = (doc) => find(chatBody(doc), (n) => n.tagName === "button" && hasClass(n, "toolhead"));
const REDUCED = { matchMedia: (q) => ({ matches: q.includes("prefers-reduced-motion") }) };
const win = (id) => EXPLORER.replay.windows.find((w) => w.id === id);
const live1 = (w) => w.timers.filter(Boolean);

test("the chat view lists the eight windows and a click writes only a checked chat hash", async () => {
  const { doc, win: w, app } = await boot({ hash: "#/chat" });
  assert.equal(libButtons(doc).length, nE1);
  assert.equal(libButtons(doc)[0].children[0].textContent, "w01");
  assert.ok(chatBody(doc).textContent.includes("Incident library (synthetic)"));
  assert.ok(chatBody(doc).textContent.includes("No model is called."));
  const writes = [];
  w.location = { set hash(v) { writes.push(v); }, get hash() { return "#/chat"; } };
  libButtons(doc)[2].fire("click");
  assert.deepEqual(writes, ["#/chat/w03"]);
  for (const bad of ["nope", "../x", "<img>", "", 5]) assert.equal(c.goChat(app, bad), false, String(bad));
  assert.equal(c.goChat(app, null), true);
  assert.deepEqual(writes, ["#/chat/w03", "#/chat"]);
});

test("Open replay writes the chat hash and selects the conversation tab", async () => {
  const { doc, win: w } = await boot({ hash: "#/runs/e1/w01", winOver: PHONE });
  const writes = [];
  w.location = { set hash(v) { writes.push(v); }, get hash() { return "#/runs/e1/w01"; } };
  doc.nodes["tab-evidence"].fire("click");
  find(facts(doc), (n) => n.id === "open-replay")[0].fire("click");
  assert.deepEqual(writes, ["#/chat/w01"]);
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "chat");
});

test("a window starts paused with the question; Step reveals one item at a time in order", async () => {
  const { doc } = await boot({ hash: "#/chat/w01" });
  assert.deepEqual(kinds(doc), ["msg ask"]);
  assert.equal(ctl(doc, "Pause").disabled, true);
  assert.equal(ctl(doc, "Restart").disabled, true);
  ctl(doc, "Step").focus();
  ctl(doc, "Step").fire("click");
  assert.deepEqual(kinds(doc), ["msg ask", "toolcard"]);
  assert.equal(live(doc), "Tool call t1: window_overview, 8 rows.");
  ctl(doc, "Step").fire("click");
  ctl(doc, "Step").fire("click");
  assert.deepEqual(kinds(doc), ["msg ask", "toolcard", "toolcard", "msg answer"]);
  assert.equal(live(doc), "Answer: a finding on issuer p07.");
  assert.equal(ctl(doc, "Step").disabled, true);
  assert.equal(ctl(doc, "Show all").disabled, true);
  assert.equal(ctl(doc, "Play").disabled, true);
  assert.equal(ctl(doc, "Restart").disabled, false);
  assert.equal(doc.activeElement, ctl(doc, "Restart"));
});

test("Play reveals with timers, Pause stops them, Restart starts again, Show all finishes", async () => {
  const { doc, win: w } = await boot({ hash: "#/chat/w03" });
  ctl(doc, "Play").focus();
  ctl(doc, "Play").fire("click");
  assert.equal(kinds(doc).length, 2);
  assert.equal(ctl(doc, "Play").disabled, true);
  assert.equal(ctl(doc, "Pause").disabled, false);
  assert.equal(doc.activeElement, ctl(doc, "Pause"));
  assert.equal(live1(w).length, 1);
  assert.equal(live1(w)[0].ms, 1200);
  live1(w)[0].fn();
  assert.equal(kinds(doc).length, 3);
  assert.equal(live1(w).length, 2); // the fired timer stays in the list; a new one is set
  ctl(doc, "Pause").focus();
  ctl(doc, "Pause").fire("click");
  assert.equal(live(doc), "Paused.");
  assert.equal(live1(w).length, 1); // the new timer was cleared
  assert.equal(ctl(doc, "Play").disabled, false);
  assert.equal(doc.activeElement, ctl(doc, "Play"));
  const before = kinds(doc).length;
  live1(w).forEach((t) => t.fn());
  assert.equal(kinds(doc).length, before); // a stale timer does nothing once paused
  ctl(doc, "Play").fire("click");
  assert.equal(kinds(doc).length, before + 1);
  assert.equal(ctl(doc, "Pause").disabled, true); // the window is complete
  ctl(doc, "Restart").fire("click");
  assert.deepEqual(kinds(doc), ["msg ask"]);
  assert.equal(live(doc), "Replay restarted.");
  ctl(doc, "Show all").fire("click");
  assert.equal(kinds(doc).length, 4);
  assert.equal(live(doc), "All 4 items shown.");
});

test("leaving the window stops the timer", async () => {
  const { doc, win: w } = await boot({ hash: "#/chat/w03" });
  ctl(doc, "Play").fire("click");
  assert.equal(live1(w).length, 1);
  w.location.hash = "#/runs";
  w.fire("hashchange");
  assert.ok(w.cleared.length >= 1);
  assert.equal(live1(w).length, 0);
});

test("reduced motion shows every item at once and sets no timer", async () => {
  const { doc, win: w } = await boot({ hash: "#/chat/w01", winOver: REDUCED });
  assert.deepEqual(kinds(doc), ["msg ask", "toolcard", "toolcard", "msg answer"]);
  assert.ok(chatBody(doc).textContent.includes("Reduced motion is on"));
  assert.equal(ctl(doc, "Play").disabled, true);
  assert.equal(live(doc), "All 4 items shown.");
  ctl(doc, "Restart").fire("click");
  assert.deepEqual(kinds(doc), ["msg ask"]);
  ctl(doc, "Step").fire("click");
  ctl(doc, "Show all").fire("click");
  assert.equal(w.timers.length, 0);
});

test("a tool card is a button with aria-expanded and aria-controls that opens its body", async () => {
  const { doc } = await boot({ hash: "#/chat/w01", winOver: REDUCED });
  const head = toolHeads(doc)[1];
  assert.equal(head.getAttribute("aria-expanded"), "false");
  const body = find(chatBody(doc), (n) => n.id === head.getAttribute("aria-controls"))[0];
  assert.equal(body.id, "tool-body-1");
  assert.equal(body.hidden, true);
  head.fire("click");
  assert.equal(head.getAttribute("aria-expanded"), "true");
  assert.equal(body.hidden, false);
  assert.ok(body.textContent.includes("Arguments: issuer=p07"));
  head.fire("click");
  assert.equal(body.hidden, true);
  find(body, (n) => n.tagName === "button")[0].fire("click");
  assert.ok(evidence(doc).textContent.includes("t2 series"));
  assert.equal(chips(doc)[0].getAttribute("aria-pressed"), "false");
});

test("a chip is a toggle button; it shows the cited row and column in the evidence table", async () => {
  const { doc } = await boot({ hash: "#/chat/w03", winOver: REDUCED });
  const [a, b] = chips(doc);
  assert.deepEqual([a.textContent, b.textContent], ["t1", "t2"]);
  assert.equal(a.getAttribute("aria-pressed"), "false");
  a.fire("click");
  assert.equal(a.getAttribute("aria-pressed"), "true");
  const table = find(evidence(doc), (n) => n.tagName === "table")[0];
  const cols = find(table, (n) => n.tagName === "th" && n.getAttribute("scope") === "col");
  assert.deepEqual(cols.map((n) => n.textContent), ["issuer", "reject_rate", "volume"]);
  assert.deepEqual(cols.filter((n) => hasClass(n, "hit")).map((n) => n.textContent), ["reject_rate"]);
  const rows = find(table, (n) => n.tagName === "tbody")[0].children;
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.map((r) => hasClass(r, "sel")), [false, false, true, false, false, false, false, false]);
  const lit = find(table, (n) => hasClass(n, "hit") && n.tagName === "td");
  assert.deepEqual(lit.map((n) => n.textContent), ["0.083"]);
  assert.equal(rows[2].children[0].tagName, "th");
  assert.equal(rows[2].children[0].getAttribute("scope"), "row");
  b.fire("click");
  assert.equal(a.getAttribute("aria-pressed"), "false");
  assert.equal(b.getAttribute("aria-pressed"), "true");
  const lit2 = find(evidence(doc), (n) => hasClass(n, "hit") && n.tagName === "td");
  assert.deepEqual(lit2.map((n) => n.textContent), ["0.09"]);
});

test("on a phone a chip opens the evidence tab and moves the focus there", async () => {
  const { doc } = await boot({ hash: "#/chat/w01", winOver: { matchMedia: () => ({ matches: true }) } });
  chips(doc)[0].fire("click");
  assert.equal(doc.nodes.app.getAttribute("data-tab"), "evidence");
  assert.equal(doc.activeElement, doc.nodes["tab-evidence"]);
});

test("cites resolve against the loaded steps; a wrong, missing or mismatched cite is unsupported", async () => {
  const w01 = win("w01");
  const num = w01.answer.numbers[0];
  const ok = c.resolveCite(w01, num);
  assert.deepEqual([ok.index, ok.col], [6, "reject_rate"]);
  const bad = [
    { ...num, cite: null },
    { ...num, cite: undefined },
    { ...num, cite: "t1:rows.6" },
    { ...num, cite: "T1:rows.6.reject_rate" },
    { ...num, cite: "t9:rows.6.reject_rate" },
    { ...num, cite: "t1:rows.99.reject_rate" },
    { ...num, cite: "t1:rows.6.nope" },
    { ...num, cite: "t1:rows.6.__proto__" },
    { ...num, cite: "t1:rows.6.reject_rate " },
    { ...num, cite: "t1:rows.99999999999999999999.reject_rate" },
    { ...num, value: 0.5 },
    { ...num, value: "0.064" },
    null,
  ];
  for (const n of bad) assert.equal(c.resolveCite(w01, n), null, JSON.stringify(n));
  // w07 invents a peak that the cited row does not hold; w08 reports an issuer no tool returned.
  const { doc } = await boot({ hash: "#/chat/w07", winOver: REDUCED });
  assert.equal(chips(doc).length, 1);
  const marks = find(chatBody(doc), (n) => hasClass(n, "unsupported"));
  assert.deepEqual(marks.map((n) => n.textContent), ["unsupported, no tool evidence"]);
  const w8 = await boot({ hash: "#/chat/w08", winOver: REDUCED });
  assert.ok(chatBody(w8.doc).textContent.includes("p99 (unsupported, no tool evidence)"));
  assert.equal(c.issuerInEvidence(win("w08"), "p99"), false);
  assert.equal(c.issuerInEvidence(win("w08"), "p01"), true);
  assert.equal(
    c.itemSentence(win("w07"), { kind: "answer" }),
    "Answer: a finding on issuer p05. 1 number unsupported.",
  );
});

test("a stopped window shows the notice and no answer", async () => {
  const { doc } = await boot({ hash: "#/chat/w04", winOver: REDUCED });
  assert.deepEqual(kinds(doc), ["msg ask", "toolcard", "msg stopped"]);
  const stopped = thread(doc).children[2];
  assert.equal(stopped.getAttribute("role"), "group");
  assert.ok(stopped.textContent.includes("stopped before an answer"));
  assert.ok(stopped.textContent.includes("input cap"));
  assert.equal(chips(doc).length, 0);
  assert.equal(live(doc), "All 3 items shown.");
});

test("a clean window answers with no finding and no numbers", async () => {
  const { doc } = await boot({ hash: "#/chat/w02", winOver: REDUCED });
  assert.equal(chips(doc).length, 0);
  assert.ok(chatBody(doc).textContent.includes("No sustained effect on any issuer."));
  assert.equal(c.itemSentence(win("w02"), { kind: "answer" }), "Answer: no finding.");
});

test("an unknown window shows one line and the library; the evidence card starts empty", async () => {
  const { doc } = await boot({ hash: "#/chat/w99" });
  assert.ok(chatBody(doc).textContent.includes("That window is not in the replay list."));
  assert.equal(libButtons(doc).length, nE1);
  assert.equal(evidence(doc).textContent, "Select a citation in an answer to see the tool result behind it.");
});

test("a failed load shows one line in the chat view", async () => {
  const { doc } = await boot({ hash: "#/chat/w01", data: async () => ({ status: 500 }) });
  assert.equal(chatBody(doc).textContent, "The run data did not load.");
});

test("the focus moves to the window heading when the window changes inside chat", async () => {
  const { doc, win: w } = await boot({ hash: "#/chat" });
  w.location.hash = "#/chat/w02";
  w.fire("hashchange");
  assert.equal(doc.activeElement.tagName, "h2");
  assert.ok(doc.activeElement.textContent.includes("w02"));
  assert.equal(doc.activeElement.getAttribute("tabindex"), "-1");
});

test("hostile replay data is text only and never becomes a chip, a class or a hash", async () => {
  const data = clone();
  const h = HOSTILE;
  data.replay.windows = [{
    id: "wh-1", from: h[0], to: h[1], status: "answered", stop_reason: h[2], truth: [],
    steps: [
      { n: 1, tool: h[0], args_summary: h[3], result_summary: { row_count: h[1], rows: [
        { issuer: h[0], reject_rate: 0.5, volume: 7 }, h[1], null, { issuer: h[3], "bad key": 2 },
      ] } },
      h[2], null, { n: "1", tool: "x" },
    ],
    answer: { finding: true, issuer: h[1], type: h[2], start: h[3], note: h[3], numbers: [
      { label: h[0], value: 0.5, cite: "t1:rows.0.reject_rate" },
      { label: h[1], value: 0.5, cite: h[1] },
      { label: h[2], value: "0.5", cite: "t1:rows.0.reject_rate" },
      h[0], null,
    ] },
  }];
  const { doc } = await boot({ hash: "#/chat/wh-1", data, winOver: REDUCED });
  assert.equal(chips(doc).length, 1);
  chips(doc)[0].fire("click");
  for (const node of doc.created) {
    assert.ok(ALLOWED_TAGS.has(node.tagName), node.tagName);
    for (const name of Object.keys(node.attrs)) assert.ok(ALLOWED_ATTRS.has(name), name);
    for (const value of Object.values(node.attrs)) assert.ok(!value.includes("<img"), value.slice(0, 30));
    for (const word of node.className.split(" ").filter(Boolean)) assert.ok(ALLOWED_CLASSES.has(word), word);
    assert.equal(node.own !== "" && node.children.length > 0, false);
    assert.ok(node.id === "" || node.id === "open-replay" || /^tool-body-\d$/.test(node.id));
  }
  assert.ok(chatBody(doc).textContent.includes(h[3]));
  assert.ok(evidence(doc).textContent.includes(h[0]));
  const marks = find(chatBody(doc), (n) => hasClass(n, "unsupported"));
  assert.equal(marks.length, 2);
});

// ---- the service worker registration (plan 19.3) ----

test("registerWorker asks for the relative worker with the console folder as scope", async () => {
  const calls = [];
  const win = {
    navigator: {
      serviceWorker: {
        register: (...args) => {
          calls.push(args);
          return Promise.resolve({});
        },
      },
    },
  };
  await c.registerWorker(win);
  assert.deepEqual(calls, [["sw.js", { scope: "./" }]]);
});

test("registerWorker does nothing without the API and swallows a refusal", async () => {
  assert.equal(c.registerWorker({}), null);
  assert.equal(c.registerWorker({ navigator: {} }), null);
  assert.equal(c.registerWorker({ navigator: { serviceWorker: {} } }), null);
  const win = { navigator: { serviceWorker: { register: () => Promise.reject(new Error("no")) } } };
  assert.equal(await c.registerWorker(win), null);
});
