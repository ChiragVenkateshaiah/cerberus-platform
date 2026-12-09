"use strict";
// The service worker of Cerberus Console (plan 19.3; ADR 0035 Decision 4).
// The build copies this file to console/sw.js and fills in the two placeholders below.
// Rules, in order of importance:
// 1. It answers only a GET for a file on its own origin whose path is named in ASSETS. That list
//    is the build's own list of static console files. Any other request is not touched: the
//    handler returns without respondWith, so the browser sends it as if no worker existed.
//    The API, Cognito, tokens, redirects with a query string and every non-GET stay on the network.
// 2. It never reads or writes a header, a cookie or a body of a request it does not own.
// 3. It stores only a 200 response of its own origin, under the cache of this build.
// 4. Offline: the shell if it is cached, else a short notice page (offline.html).
// No push, no sync, no message handler, no import, no skipWaiting. A new build takes over when
// the old tabs close.

const BUILD = "__BUILD_ID__";
const ASSET_LIST = "__ASSETS__";
const CACHE_PREFIX = "cerberus-console-";
const CACHE = CACHE_PREFIX + BUILD;
const SHELL = "index.html";
const OFFLINE = "offline.html";
// A second lock: even if the build wrote one of these into ASSETS, the worker would ignore it.
const NEVER = /(^|\/)(api|auth|oauth2?|login|logout|token|cognito|session|config\.json)(\/|\.|$)/i;

const SCOPE = new URL(self.registration.scope).pathname; // "/console/"
const ASSETS = ASSET_LIST.split(",").filter((name) => name && !NEVER.test(name));
const ALLOWED = new Set(ASSETS.map((name) => SCOPE + name));

function owned(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.search || url.username || url.password) return null;
  if (!ALLOWED.has(url.pathname) || NEVER.test(url.pathname)) return null;
  return url;
}

function storable(response) {
  return response && response.status === 200 && response.type === "basic";
}

async function precache() {
  const cache = await caches.open(CACHE);
  // Each file is fetched fresh (no HTTP cache). One failure fails the install, and the old
  // worker, if any, stays in charge.
  await cache.addAll(ASSETS.map((name) => new Request(SCOPE + name, { cache: "reload" })));
}

async function cleanup() {
  const names = await caches.keys();
  await Promise.all(
    names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE).map((name) => caches.delete(name)),
  );
  await self.clients.claim();
}

async function shell(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (storable(fresh)) await cache.put(request, fresh.clone());
    return fresh;
  } catch (error) {
    return (await cache.match(request)) || (await cache.match(SCOPE + OFFLINE)) || Response.error();
  }
}

async function asset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (storable(fresh)) await cache.put(request, fresh.clone());
  return fresh;
}

self.addEventListener("install", (event) => event.waitUntil(precache()));
self.addEventListener("activate", (event) => event.waitUntil(cleanup()));
self.addEventListener("fetch", (event) => {
  const url = owned(event.request);
  if (!url) return;
  // The shell and the notice page are checked with the network first; hashed files never change.
  const fresh = url.pathname === SCOPE + SHELL || url.pathname === SCOPE + OFFLINE;
  event.respondWith(fresh ? shell(event.request) : asset(event.request));
});
