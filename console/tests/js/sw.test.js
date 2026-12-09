"use strict";
// Behaviour of the Cerberus Console service worker with a fake Cache API (plan 19.3).
// Run: node --test console/tests/js/*.test.js
// The template is filled in here as the build does it, and run in a vm with a fake `self`.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.join(__dirname, "..", "..", "..");
const TEMPLATE = fs.readFileSync(
  path.join(REPO, "console", "cerberus_landing", "static", "sw.js"),
  "utf8",
);
const ORIGIN = "https://console.example";
const SCOPE = "/console/";
const BUILD = "0123456789abcdef";
const ASSETS = [
  "index.html",
  "offline.html",
  "console.0123456789.css",
  "console.0123456789.js",
  "explorer.0123456789.json",
];

function fill(assets) {
  return TEMPLATE.replace("__BUILD_ID__", BUILD).replace("__ASSETS__", assets.join(","));
}

class FakeResponse {
  constructor(body, { status = 200, type = "basic" } = {}) {
    this.body = body;
    this.status = status;
    this.type = type;
  }
  clone() {
    return new FakeResponse(this.body, { status: this.status, type: this.type });
  }
  static error() {
    return new FakeResponse("", { status: 0, type: "error" });
  }
}

class FakeRequest {
  constructor(url, init = {}) {
    this.url = new URL(url, ORIGIN).href;
    this.method = init.method || "GET";
    this.cache = init.cache || "default";
  }
}

// One fake world per test: caches, a network that can fail, and a log of every network call.
function world(assets = ASSETS) {
  const stores = new Map();
  const log = { fetched: [], puts: [], deleted: [], claimed: 0 };
  const net = { online: true, status: 200, type: "basic" };
  const cacheFor = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async (req) => store.get(typeof req === "string" ? new URL(req, ORIGIN).href : req.url),
      put: async (req, res) => {
        log.puts.push([name, req.url]);
        store.set(req.url, res);
      },
      addAll: async (reqs) => {
        for (const req of reqs) {
          log.fetched.push(req.url);
          if (!net.online) throw new TypeError("offline");
          store.set(req.url, new FakeResponse("body of " + req.url));
        }
      },
    };
  };
  const listeners = {};
  const self = {
    registration: { scope: ORIGIN + SCOPE },
    location: { origin: ORIGIN },
    clients: { claim: async () => void (log.claimed += 1) },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
  };
  const context = {
    self,
    URL,
    Request: FakeRequest,
    Response: FakeResponse,
    Set,
    Promise,
    TypeError,
    caches: {
      open: async (name) => cacheFor(name),
      keys: async () => [...stores.keys()],
      delete: async (name) => {
        log.deleted.push(name);
        return stores.delete(name);
      },
    },
    fetch: async (req) => {
      log.fetched.push(req.url);
      if (!net.online) throw new TypeError("offline");
      return new FakeResponse("network " + req.url, { status: net.status, type: net.type });
    },
  };
  vm.createContext(context);
  vm.runInContext(fill(assets), context);
  return { listeners, stores, log, net, context };
}

// Fires a fetch event. Returns { handled, response } and never throws for a request it ignores.
async function fire(w, url, init) {
  const request = url instanceof FakeRequest ? url : new FakeRequest(url, init);
  let pending = null;
  const event = {
    request,
    respondWith: (p) => {
      pending = p;
    },
  };
  w.listeners.fetch(event);
  return { handled: pending !== null, response: pending ? await pending : null };
}

async function lifecycle(w, type) {
  let pending = null;
  w.listeners[type]({
    waitUntil: (p) => {
      pending = p;
    },
  });
  await pending;
}

const CACHE = "cerberus-console-" + BUILD;
const SHELL_URL = ORIGIN + SCOPE + "index.html";

test("the worker registers only install, activate and fetch", () => {
  const w = world();
  assert.deepEqual(Object.keys(w.listeners).sort(), ["activate", "fetch", "install"]);
});

test("install precaches exactly the build's file list, fresh from the network", async () => {
  const w = world();
  await lifecycle(w, "install");
  assert.deepEqual(
    w.log.fetched,
    ASSETS.map((a) => ORIGIN + SCOPE + a),
  );
  assert.deepEqual([...w.stores.keys()], [CACHE]);
  assert.equal(w.stores.get(CACHE).size, ASSETS.length);
});

test("a failed install precache fails the install", async () => {
  const w = world();
  w.net.online = false;
  await assert.rejects(lifecycle(w, "install"));
});

test("activate deletes only older console caches, keeps this one and others, and claims", async () => {
  const w = world();
  w.stores.set("cerberus-console-oldbuild", new Map());
  w.stores.set(CACHE, new Map());
  w.stores.set("something-else", new Map());
  await lifecycle(w, "activate");
  assert.deepEqual(w.log.deleted, ["cerberus-console-oldbuild"]);
  assert.deepEqual([...w.stores.keys()].sort(), [CACHE, "something-else"].sort());
  assert.equal(w.log.claimed, 1);
});

// ---- fail closed: nothing but the allowlist is answered or stored ----

const IGNORED = [
  ["the API", ORIGIN + "/api/status"],
  ["an API path under the console folder", ORIGIN + SCOPE + "api/status"],
  ["a token route", ORIGIN + "/api/token"],
  ["the Cognito host", "https://cerberus-console.auth.us-east-1.amazoncognito.com/oauth2/token"],
  ["a Cognito path on this origin", ORIGIN + "/oauth2/idpresponse"],
  ["a login route", ORIGIN + SCOPE + "login"],
  ["the sign-in redirect with a code", ORIGIN + SCOPE + "index.html?code=abc&state=xyz"],
  ["an allowed name with a query", ORIGIN + SCOPE + "console.0123456789.js?x=1"],
  ["a file that is not on the list", ORIGIN + SCOPE + "other.js"],
  ["the config file", ORIGIN + SCOPE + "config.json"],
  ["a file in a sub folder", ORIGIN + SCOPE + "sub/console.0123456789.js"],
  ["a listed name outside the folder", ORIGIN + "/console.0123456789.js"],
  ["the landing page", ORIGIN + "/index.html"],
  ["live.json", ORIGIN + "/live.json"],
  ["another origin with a listed path", "https://evil.example" + SCOPE + "index.html"],
  ["a path trying to leave the folder", ORIGIN + SCOPE + "../api/status"],
  ["an encoded dot path", ORIGIN + SCOPE + "%2e%2e/api/status"],
  ["credentials in the URL", "https://user:pw@console.example" + SCOPE + "index.html"],
];

for (const [label, url] of IGNORED) {
  test(`fail closed: ${label} is not answered and not cached`, async () => {
    const w = world();
    await lifecycle(w, "install");
    const before = w.log.fetched.length;
    const { handled } = await fire(w, url);
    assert.equal(handled, false);
    assert.equal(w.log.fetched.length, before, "the worker made a network call");
    assert.deepEqual(w.log.puts, []);
  });
}

for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
  test(`fail closed: ${method} to a listed path is not answered`, async () => {
    const w = world();
    const { handled } = await fire(w, ORIGIN + SCOPE + "index.html", { method });
    assert.equal(handled, false);
    assert.deepEqual(w.log.puts, []);
  });
}

test("fail closed: an unsafe name in the list is dropped by the worker itself", async () => {
  const w = world([...ASSETS, "api/status", "token.json", "config.json", "login", ""]);
  await lifecycle(w, "install");
  assert.deepEqual(
    w.log.fetched,
    ASSETS.map((a) => ORIGIN + SCOPE + a),
  );
  for (const bad of ["api/status", "token.json", "config.json", "login"]) {
    assert.equal((await fire(w, ORIGIN + SCOPE + bad)).handled, false);
  }
  assert.deepEqual(w.log.puts, []);
});

test("fail closed: a hostile run of requests never puts anything outside the list in a cache", async () => {
  const w = world();
  await lifecycle(w, "install");
  const paths = ["api/x", "api/token", "oauth2/token", "x.json", "?code=1", "a/b", "config.json"];
  for (const p of paths) await fire(w, ORIGIN + SCOPE + p);
  for (const p of paths) await fire(w, ORIGIN + "/" + p);
  const allowed = new Set(ASSETS.map((a) => ORIGIN + SCOPE + a));
  for (const [, url] of w.log.puts) assert.ok(allowed.has(url), url);
  for (const key of w.stores.get(CACHE).keys()) assert.ok(allowed.has(key), key);
});

// ---- what it does answer ----

test("a hashed file is answered from the cache without the network", async () => {
  const w = world();
  await lifecycle(w, "install");
  const before = w.log.fetched.length;
  const { handled, response } = await fire(w, ORIGIN + SCOPE + "console.0123456789.js");
  assert.equal(handled, true);
  assert.equal(response.body, "body of " + ORIGIN + SCOPE + "console.0123456789.js");
  assert.equal(w.log.fetched.length, before);
});

test("a listed file missing from the cache is fetched and stored once", async () => {
  const w = world();
  const { response } = await fire(w, ORIGIN + SCOPE + "console.0123456789.css");
  assert.equal(response.body, "network " + ORIGIN + SCOPE + "console.0123456789.css");
  assert.deepEqual(w.log.puts, [[CACHE, ORIGIN + SCOPE + "console.0123456789.css"]]);
});

test("a response that is not a plain 200 is passed on but never stored", async () => {
  for (const [status, type] of [
    [404, "basic"],
    [500, "basic"],
    [304, "basic"],
    [200, "opaque"],
    [200, "cors"],
    [200, "opaqueredirect"],
  ]) {
    const w = world();
    w.net.status = status;
    w.net.type = type;
    const { response } = await fire(w, ORIGIN + SCOPE + "explorer.0123456789.json");
    assert.equal(response.status, status);
    assert.deepEqual(w.log.puts, [], `${status} ${type}`);
  }
});

test("the shell goes to the network first and the fresh copy replaces the cached one", async () => {
  const w = world();
  await lifecycle(w, "install");
  const { response } = await fire(w, SHELL_URL);
  assert.equal(response.body, "network " + SHELL_URL);
  assert.deepEqual(w.log.puts, [[CACHE, SHELL_URL]]);
  assert.equal(w.stores.get(CACHE).get(SHELL_URL).body, "network " + SHELL_URL);
});

test("offline: the cached shell is shown, and its own offline banner tells the user", async () => {
  const w = world();
  await lifecycle(w, "install");
  w.net.online = false;
  const { response } = await fire(w, new FakeRequest(SHELL_URL));
  assert.equal(response.body, "body of " + SHELL_URL);
});

test("offline with no cached shell: the notice page is shown", async () => {
  const w = world();
  await lifecycle(w, "install");
  w.stores.get(CACHE).delete(SHELL_URL);
  w.net.online = false;
  const { response } = await fire(w, new FakeRequest(SHELL_URL));
  assert.equal(response.body, "body of " + ORIGIN + SCOPE + "offline.html");
});

test("offline with an empty cache: a network error, never a made-up page", async () => {
  const w = world();
  w.net.online = false;
  const { response } = await fire(w, new FakeRequest(SHELL_URL));
  assert.equal(response.type, "error");
});

test("offline: an API call is not touched, so the page sees a plain network failure", async () => {
  const w = world();
  await lifecycle(w, "install");
  w.net.online = false;
  const { handled } = await fire(w, ORIGIN + "/api/status");
  assert.equal(handled, false);
});
