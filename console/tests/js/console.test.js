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
    this.className = "";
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
  "nav-chat": "button",
  "nav-runs": "button",
  menu: "button",
  sessions: "div",
  "tab-chat": "button",
  "tab-evidence": "button",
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
  assert.deepEqual(c.parseHash("#/runs"), { view: "runs", tab: null, id: null });
  assert.deepEqual(c.parseHash("#/runs/launch"), { view: "runs", tab: "launch", id: null });
  assert.deepEqual(c.parseHash("#/runs/e1-replay/w03"), {
    view: "runs",
    tab: "e1-replay",
    id: "w03",
  });
  for (const bad of ["", "#", "#/", "#/nothing", "#/chat/x", "#/runs/", "#/runs/A", "#/runs/a/b/c"]) {
    assert.equal(c.parseHash(bad), null, bad);
  }
  for (const bad of ["#/runs/a/<img>", "#/runs/javascript:alert(1)", "#/runs/a/" + "x".repeat(65)]) {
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

test("the views say what is not built and name the view", async () => {
  const { doc } = await boot({ hash: "#/chat" });
  assert.equal(doc.nodes["chat-body"].textContent, "Not built in this version yet: Chat.");
  const runs = doc.nodes["runs-body"].textContent;
  assert.ok(runs.startsWith("Not built in this version yet: Run explorer."), runs);
  assert.ok(runs.includes(`${EXPLORER.runs.length} recorded runs are loaded.`), runs);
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
  assert.ok(shell.doc.nodes["runs-body"].textContent.includes("4 recorded runs are loaded."));
  for (const node of shell.doc.created) {
    assert.equal(node.tagName, "p");
    assert.deepEqual(node.attrs, {});
    assert.equal(node.children.length, 0);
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
