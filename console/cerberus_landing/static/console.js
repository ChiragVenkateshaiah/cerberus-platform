"use strict";
// The only script of Cerberus Console v0.1 (plan 19.1b PR1; ADR 0035).
// It does five things, and it never builds markup from text.
// 1. A hash router: #/chat and #/runs/<tab>/<id>. Any other hash goes to #/chat.
// 2. The explorer data: one same-origin file, named in the page's cerberus-data meta tag,
//    checked for its shape before use. A failure shows a banner and the shell keeps working.
// 3. The light and dark theme button. The choice lives in localStorage; the page may flash
//    once on first paint because an inline script is not allowed.
// 4. The offline banner, the phone menu and the phone tab row.
// 5. Honest empty states for the two views. The views themselves come in later steps.
// Every word from data goes in with textContent. There is no link, image or URL from data.

const THEME_KEY = "cerberus-console-theme";
// A flat, hashed file name written by the build: no scheme, no slash.
const DATA_NAME_RE = /^explorer\.[0-9a-f]{10}\.json$/;
const CHAT_HASH = "#/chat";
const RUNS_RE = /^#\/runs(?:\/([a-z0-9-]{1,32})(?:\/([A-Za-z0-9._-]{1,64}))?)?$/;
// The constant labels that cerberus_landing/explorer.py writes into the data file.
const DATA_LABELS = {
  run: "recorded run of synthetic data",
  replay: "synthetic",
  persona: "(fictional)",
};
const TITLES = { chat: "Chat", runs: "Run explorer" };
const NOT_BUILT = "Not built in this version yet";
const TAB_ORDER = ["chat", "evidence"];

// One element with plain text. The text never becomes markup.
function el(doc, tag, cls, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

// {view: "chat"} or {view: "runs", tab, id}, or null for any other hash.
function parseHash(hash) {
  if (hash === CHAT_HASH) return { view: "chat", tab: null, id: null };
  const m = typeof hash === "string" ? RUNS_RE.exec(hash) : null;
  if (!m) return null;
  return { view: "runs", tab: m[1] || null, id: m[2] || null };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// True only for the shape this page reads. Anything else is treated as a failed load.
function dataShapeOk(data) {
  if (!isObject(data) || data.schema_version !== 1) return false;
  if (!isObject(data.labels)) return false;
  for (const key of Object.keys(DATA_LABELS)) {
    if (data.labels[key] !== DATA_LABELS[key]) return false;
  }
  if (!isObject(data.e1_live) || data.e1_live.published !== false) return false;
  return Array.isArray(data.runs) && isObject(data.detail) && isObject(data.replay);
}

// The checked data, or null (no meta tag, a bad name, any status but 200, bad JSON, bad shape).
async function loadData(doc, fetchFn) {
  const meta = doc.getElementsByName("cerberus-data")[0];
  const name = meta ? meta.getAttribute("content") : null;
  if (typeof name !== "string" || !DATA_NAME_RE.test(name)) return null;
  try {
    const res = await fetchFn(name, { credentials: "same-origin" });
    if (!res || res.status !== 200) return null;
    const data = await res.json();
    return dataShapeOk(data) ? data : null;
  } catch {
    return null;
  }
}

function readTheme(win) {
  try {
    const value = win.localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function saveTheme(win, value) {
  try {
    win.localStorage.setItem(THEME_KEY, value);
  } catch {
    // Storage is blocked or full: the theme then lasts for this visit only.
  }
}

function currentTheme(win, root) {
  const set = root.getAttribute("data-theme");
  if (set === "light" || set === "dark") return set;
  const dark = win.matchMedia && win.matchMedia("(prefers-color-scheme: dark)").matches;
  return dark ? "dark" : "light";
}

function toggleTheme(win, root) {
  const next = currentTheme(win, root) === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  saveTheme(win, next);
  return next;
}

function showEmpty(app, container, view) {
  container.textContent = "";
  container.appendChild(el(app.doc, "p", "empty", `${NOT_BUILT}: ${TITLES[view]}.`));
  if (view === "runs" && app.data && Array.isArray(app.data.runs)) {
    const n = app.data.runs.length;
    container.appendChild(el(app.doc, "p", "empty", `${n} recorded runs are loaded.`));
  }
}

function renderViews(app) {
  showEmpty(app, app.chatBody, "chat");
  showEmpty(app, app.runsBody, "runs");
}

function applyRoute(app, route, moveFocus) {
  app.route = route;
  app.viewChat.hidden = route.view !== "chat";
  app.viewRuns.hidden = route.view !== "runs";
  app.navChat.setAttribute("aria-current", route.view === "chat" ? "page" : "false");
  app.navRuns.setAttribute("aria-current", route.view === "runs" ? "page" : "false");
  app.title.textContent = TITLES[route.view];
  if (moveFocus) app.title.focus();
}

// Reads the hash. An unknown hash is replaced by #/chat without a new history entry.
function onHash(app, moveFocus) {
  let route = parseHash(app.win.location.hash);
  if (!route) {
    route = parseHash(CHAT_HASH);
    try {
      app.win.history.replaceState(null, "", CHAT_HASH);
    } catch {
      app.win.location.hash = CHAT_HASH;
    }
  }
  applyRoute(app, route, moveFocus);
}

function setMenu(app, open) {
  app.menu.setAttribute("aria-expanded", String(open));
  app.sessions.setAttribute("data-open", String(open));
}

function selectTab(app, name, moveFocus) {
  TAB_ORDER.forEach((tab) => {
    const node = tab === "chat" ? app.tabChat : app.tabEvidence;
    node.setAttribute("aria-selected", String(tab === name));
    node.setAttribute("tabindex", tab === name ? "0" : "-1");
    if (tab === name && moveFocus) node.focus();
  });
  app.root.setAttribute("data-tab", name);
}

function onTabKey(app, event) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  if (typeof event.preventDefault === "function") event.preventDefault();
  const index = TAB_ORDER.indexOf(app.root.getAttribute("data-tab"));
  let next = index;
  if (event.key === "ArrowRight") next = (index + 1) % TAB_ORDER.length;
  if (event.key === "ArrowLeft") next = (index + TAB_ORDER.length - 1) % TAB_ORDER.length;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = TAB_ORDER.length - 1;
  selectTab(app, TAB_ORDER[next], true);
}

function setOffline(app, offline) {
  app.offline.hidden = !offline;
}

// Wires the page. Returns the app object and `ready`, which settles when the data load ends.
function init(doc, win, fetchFn) {
  const get = (id) => doc.getElementById(id);
  const app = {
    doc,
    win,
    data: null,
    route: null,
    root: get("app"),
    title: get("view-title"),
    viewChat: get("view-chat"),
    viewRuns: get("view-runs"),
    chatBody: get("chat-body"),
    runsBody: get("runs-body"),
    navChat: get("nav-chat"),
    navRuns: get("nav-runs"),
    menu: get("menu"),
    sessions: get("sessions"),
    tabChat: get("tab-chat"),
    tabEvidence: get("tab-evidence"),
    offline: get("offline"),
    loadFailed: get("load-failed"),
    themeButton: get("theme"),
  };
  const html = doc.documentElement;
  html.setAttribute("data-js", "1");

  const saved = readTheme(win);
  if (saved) html.setAttribute("data-theme", saved);
  app.themeButton.addEventListener("click", () => toggleTheme(win, html));

  app.navChat.addEventListener("click", () => {
    win.location.hash = CHAT_HASH;
  });
  app.navRuns.addEventListener("click", () => {
    win.location.hash = "#/runs";
  });
  win.addEventListener("hashchange", () => onHash(app, true));

  app.menu.addEventListener("click", () => {
    setMenu(app, app.menu.getAttribute("aria-expanded") !== "true");
  });
  app.tabChat.addEventListener("click", () => selectTab(app, "chat", false));
  app.tabEvidence.addEventListener("click", () => selectTab(app, "evidence", false));
  app.tabChat.addEventListener("keydown", (event) => onTabKey(app, event));
  app.tabEvidence.addEventListener("keydown", (event) => onTabKey(app, event));

  win.addEventListener("online", () => setOffline(app, false));
  win.addEventListener("offline", () => setOffline(app, true));
  setOffline(app, Boolean(win.navigator) && win.navigator.onLine === false);

  renderViews(app);
  onHash(app, false);
  const ready = loadData(doc, fetchFn).then((data) => {
    app.data = data;
    if (data) {
      renderViews(app);
    } else {
      app.loadFailed.hidden = false;
    }
    return data;
  });
  return { app, ready };
}

function start() {
  init(document, window, window.fetch.bind(window));
}

if (typeof document !== "undefined") {
  start();
}
if (typeof module !== "undefined") {
  module.exports = {
    DATA_NAME_RE,
    DATA_LABELS,
    THEME_KEY,
    el,
    parseHash,
    dataShapeOk,
    loadData,
    readTheme,
    saveTheme,
    toggleTheme,
    onHash,
    selectTab,
    onTabKey,
    setMenu,
    init,
  };
}
