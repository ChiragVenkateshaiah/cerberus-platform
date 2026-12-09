"use strict";
// The only script of Cerberus Console v0.1 (plan 19.1b PR1, PR2 and PR3; ADR 0035).
// It does six things, and it never builds markup from text.
// 1. A hash router: #/chat, #/chat/<window> and #/runs/<tab>/<id>. Any other hash goes to #/chat.
// 2. The explorer data: one same-origin file, named in the page's cerberus-data meta tag,
//    checked for its shape before use. A failure shows a banner and the shell keeps working.
// 3. The light and dark theme button. The choice lives in localStorage; the page may flash
//    once on first paint because an inline script is not allowed.
// 4. The offline banner, the phone menu and the phone tab row. Once the page has loaded it also
//    registers the service worker sw.js (plan 19.3) for the install and offline notice; that
//    one call is the only use of the service worker API here.
// 5. The run explorer (#/runs/<tab>/<id>): three tables and a facts panel in the inspector.
// 6. The replay player (#/chat/<window>): the recorded steps of one frozen E1 window, shown as
//    chat items with tool cards, citation chips and an evidence table. It makes no model call.
// Every word from data goes in with textContent. There is no link, image or URL from data.
// No attribute value and no class name comes from data: ids, classes and labels are fixed here,
// and a row button exists only for an id that passes ID_RE.

const THEME_KEY = "cerberus-console-theme";
// A flat, hashed file name written by the build: no scheme, no slash.
const DATA_NAME_RE = /^explorer\.[0-9a-f]{10}\.json$/;
const CHAT_HASH = "#/chat";
const CHAT_RE = /^#\/chat(?:\/([A-Za-z0-9._-]{1,64}))?$/;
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
const PHONE_QUERY = "(max-width: 600px)";
const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const TIME_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/;
const NOT_RECORDED = "Not recorded";
const DASH = "-";
// The run groups. The slug is the only part of the hash that picks a group.
const TABS = ["scale", "launch", "e1"];
const TAB_LABELS = { scale: "Scale runs", launch: "Launch Day", e1: "E1 replay" };
const CAPTIONS = {
  scale: "Scale runs: select a run to see its facts.",
  launch: "Launch Day runs: select a run to see its facts.",
  e1: "E1 replay windows: select a window to see its facts.",
};
const RUN_FACTS_EMPTY = "Select a run in the table to see its facts.";
const NOT_IN_GROUP = "That run is not in this group.";
const NO_RUN_DATA = "The run data did not load.";
const NO_RUNS = "No runs in this group.";
const NOTE_LINE = "Values are as recorded. A dash means not recorded.";
const LAUNCH_NOTE = "Launch runs have no end time, run time or cost in the record.";
const REPLAY_LINE = "Replay of a frozen synthetic sample, no model call";
const SYNTHETIC_LINE = "Illustrative values / synthetic.";
const EVIDENCE_EMPTY = "Select a citation in an answer to see the tool result behind it.";
const LOADING_WINDOWS = "Loading the replay windows.";
const NOT_A_WINDOW = "That window is not in the replay list.";
const UNSUPPORTED = "unsupported, no tool evidence";
const REDUCED_NOTE = "Reduced motion is on: every item is shown at once.";
const LIBRARY_LINE = "Choose a frozen window to replay. No model is called.";
const CITE_RE = /^t(\d+):rows\.(\d+)\.([a-z_]+)$/;
const COL_RE = /^[a-z_]{1,32}$/;
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const STEP_MS = 1200;
const MAX_STEPS = 12;
const MAX_ROWS = 20;
const MAX_COLS = 6;
const MAX_NUMBERS = 8;
// Fixed words for the status codes of the data file. The class comes from here, never from data.
const STATUS_TEXT = {
  SUCCEEDED: { text: "Succeeded", cls: "st-ok" },
  FAILED: { text: "Failed", cls: "st-bad" },
  COMPLETE: { text: "Complete", cls: "st-ok" },
  INCOMPLETE: { text: "Incomplete", cls: "st-warn" },
  RECORDED: { text: "Recorded", cls: "st-neutral" },
};
const CHECK_TEXT = {
  pass: { text: "Pass", cls: "st-ok" },
  warn: { text: "Warn", cls: "st-warn" },
  fail: { text: "Fail", cls: "st-bad" },
};
const OUTCOME_TEXT = {
  answered: { text: "Answered", cls: "st-ok" },
  stopped: { text: "Stopped", cls: "st-warn" },
};
const STOP_TEXT = { input_cap: "input cap" };
const KIND_TEXT = {
  demo: "Demo",
  exercise: "Exercise",
  rehearsal: "Rehearsal",
  launch_exercise: "Launch exercise",
  scenario_a: "Scenario A",
  scenario_bcd: "Scenarios B, C, D",
};
// Where each group's record sits in the repository. A path is shown only if generated_from lists it.
const SOURCE_PATHS = {
  scale: (id) => `observability/scale/runs/${id}.json`,
  launch: (id) => `observability/launch/runs/${id}/run.json`,
  e1: (id) => `agents/triage/frozen/records/${id}.json`,
};

// One element with plain text. The text never becomes markup.
function el(doc, tag, cls, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

// {view: "chat", id} or {view: "runs", tab, id}, or null for any other hash.
function parseHash(hash) {
  const c = typeof hash === "string" ? CHAT_RE.exec(hash) : null;
  if (c) return { view: "chat", tab: null, id: c[1] || null };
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

// ---- Text from data. Pure functions: a value in, a fixed-shape string out. ----

function own(map, key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key);
}

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// Text, or "Not recorded" for null, undefined, an empty string or a wrong type.
function fmtText(value) {
  return typeof value === "string" && value !== "" ? value : NOT_RECORDED;
}

function groupDigits(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// A number with thousands commas and a fixed count of decimals. No toLocaleString.
function fmtFixed(value, decimals) {
  if (!isNum(value)) return NOT_RECORDED;
  const abs = Math.abs(value);
  const text = abs >= 1e21 ? BigInt(Math.round(abs)).toString() : abs.toFixed(decimals);
  const parts = text.split(".");
  return (value < 0 ? "-" : "") + groupDigits(parts[0]) + (parts[1] ? "." + parts[1] : "");
}

function fmtInt(value) {
  return fmtFixed(value, 0);
}

// A plain number: whole numbers as they are, others with two decimals.
function fmtNumber(value) {
  return Number.isInteger(value) ? fmtInt(value) : fmtFixed(value, 2);
}

function fmtDuration(value) {
  if (!isNum(value) || value < 0) return NOT_RECORDED;
  const tenths = Math.round(value * 10) / 10;
  if (tenths < 60) return `${tenths.toFixed(1)} s`;
  const total = Math.round(value);
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  return `${fmtInt(Math.floor(total / 3600))} h ${Math.floor((total % 3600) / 60)} min`;
}

function fmtUsd(value, estimated) {
  if (!isNum(value)) return NOT_RECORDED;
  const text = (value < 0 ? "-" : "") + "$" + fmtFixed(Math.abs(value), 4);
  return estimated === true ? `${text} (estimated)` : text;
}

function fmtGb(value) {
  return isNum(value) ? `${fmtFixed(value, 2)} GB` : NOT_RECORDED;
}

// "2026-11-28T11:58:22Z" -> "2026-11-28 11:58 UTC". Other text stays as it is.
function fmtTime(value) {
  if (typeof value === "string" && TIME_RE.test(value)) {
    return `${value.slice(0, 10)} ${value.slice(11, 16)} UTC`;
  }
  return fmtText(value);
}

// One fact of a run: its value with the unit the data file names.
function fmtFact(value, unit) {
  if (typeof value === "string") return fmtText(value);
  if (!isNum(value)) return NOT_RECORDED;
  if (unit === "events") return `${fmtInt(value)} events`;
  if (unit === "events per second") return `${fmtInt(value)} events per second`;
  if (unit === "usd") return fmtUsd(value, false);
  if (unit === "usd per million events") return `$${fmtFixed(value, 4)} per million events`;
  if (unit === "seconds") return fmtDuration(value);
  if (unit === "gb") return fmtGb(value);
  if (unit === "requests" || unit === "minutes") return `${fmtNumber(value)} ${unit}`;
  return fmtNumber(value);
}

// {text, cls}: the word is always shown; the class comes from the fixed map only.
function statusInfo(status) {
  if (own(STATUS_TEXT, status)) return STATUS_TEXT[status];
  return { text: fmtText(status), cls: "st-neutral" };
}

function checkInfo(status) {
  if (own(CHECK_TEXT, status)) return CHECK_TEXT[status];
  return { text: fmtText(status), cls: "st-neutral" };
}

function kindText(kind) {
  return own(KIND_TEXT, kind) ? KIND_TEXT[kind] : fmtText(kind);
}

function plural(n, word) {
  return `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;
}

// The data-check result of a run: Passed, Passed with warnings, Failed with errors.
function dqText(dq) {
  if (!isObject(dq) || typeof dq.passed !== "boolean") return NOT_RECORDED;
  if (dq.passed) {
    return isNum(dq.warnings) && dq.warnings > 0 ? `Passed, ${plural(dq.warnings, "warning")}` : "Passed";
  }
  return isNum(dq.errors) ? `Failed, ${plural(dq.errors, "error")}` : "Failed";
}

function outcomeInfo(win) {
  const status = win.status;
  if (!own(OUTCOME_TEXT, status)) return { text: fmtText(status), cls: "st-neutral" };
  const info = OUTCOME_TEXT[status];
  if (status !== "stopped") return info;
  const reason = own(STOP_TEXT, win.stop_reason) ? ` (${STOP_TEXT[win.stop_reason]})` : "";
  return { text: info.text + reason, cls: info.cls };
}

function findingText(win) {
  if (!isObject(win.answer)) return "No answer";
  if (win.answer.finding === true) return "Finding";
  return win.answer.finding === false ? "No finding" : NOT_RECORDED;
}

function truthParts(item) {
  if (!isObject(item)) return [];
  const type = typeof item.type === "string" && item.type !== "" ? item.type : item.kind;
  return [item.issuer, type, item.grade].filter((v) => typeof v === "string" && v !== "");
}

function truthText(win) {
  const list = Array.isArray(win.truth) ? win.truth : [];
  const first = truthParts(list[0]).join(", ");
  if (!first) return NOT_RECORDED;
  return list.length > 1 ? `${first} +${list.length - 1} more` : first;
}

function capital(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---- The run explorer ----

// The rows of one group, as the data file lists them.
function groupRows(data, tab) {
  if (!data) return [];
  const list = tab === "e1" ? (data.replay || {}).windows : data.runs;
  if (!Array.isArray(list)) return [];
  return list.filter((row) => isObject(row) && (tab === "e1" || row.family === tab));
}

function findRow(data, tab, id) {
  return groupRows(data, tab).find((row) => row.id === id) || null;
}

function tabOf(route) {
  return route && route.tab && TABS.includes(route.tab) ? route.tab : "scale";
}

function dash(text) {
  return text === NOT_RECORDED ? DASH : text;
}

const SCALE_COLUMNS = [
  ["Run", null],
  ["Kind", (r) => kindText(r.kind)],
  ["Status", (r) => statusInfo(r.status)],
  ["Start (UTC)", (r) => fmtTime(r.start)],
  ["Events", (r) => fmtInt(r.size_events)],
  ["Run time", (r) => fmtDuration(r.run_seconds)],
  ["Events per second", (r) => fmtInt(r.events_per_second)],
  ["Cost", (r) => fmtUsd(r.cost_usd, r.cost_estimated)],
  ["Data checks", (r) => dqText(r.dq)],
];
const LAUNCH_COLUMNS = [
  ["Run", null],
  ["Kind", (r) => kindText(r.kind)],
  ["Status", (r) => statusInfo(r.status)],
  ["Start (UTC)", (r) => fmtTime(r.start)],
  ["End (UTC)", (r) => fmtTime(r.end)],
  ["Events", (r) => fmtInt(r.size_events)],
  ["Data checks", (r) => dqText(r.dq)],
];
const E1_COLUMNS = [
  ["Window", null],
  ["From (UTC)", (r) => fmtTime(r.from)],
  ["To (UTC)", (r) => fmtTime(r.to)],
  ["Truth", (r) => truthText(r)],
  ["Outcome", (r) => outcomeInfo(r)],
  ["Finding", (r) => findingText(r)],
  ["Reported issuer", (r) => fmtText(isObject(r.answer) ? r.answer.issuer : null)],
  ["Steps", (r) => fmtInt(Array.isArray(r.steps) ? r.steps.length : null)],
];
const COLUMNS = { scale: SCALE_COLUMNS, launch: LAUNCH_COLUMNS, e1: E1_COLUMNS };

function button(app, cls, text) {
  const node = el(app.doc, "button", cls, text);
  node.type = "button";
  return node;
}

function textCell(app, tag, value) {
  const cell = el(app.doc, tag);
  if (typeof value === "string") {
    cell.appendChild(el(app.doc, "span", "clip", dash(value)));
  } else {
    cell.appendChild(el(app.doc, "span", "pill " + value.cls, value.text));
  }
  return cell;
}

// The first cell of a row: a button for an id that passes ID_RE, plain text for any other.
function idCell(app, tab, row, selected, ui) {
  const cell = el(app.doc, "th");
  cell.setAttribute("scope", "row");
  const id = typeof row.id === "string" ? row.id : null;
  if (id !== null && ID_RE.test(id)) {
    const btn = button(app, "rowbtn");
    btn.appendChild(el(app.doc, "span", "clip", id));
    if (selected) btn.setAttribute("aria-current", "true");
    btn.addEventListener("click", () => onRowClick(app, tab, id));
    ui.rowBtns[id] = btn;
    cell.appendChild(btn);
  } else {
    cell.appendChild(el(app.doc, "span", "clip", fmtText(id)));
  }
  return cell;
}

function buildTable(app, tab, rows, selectedId, ui) {
  const wrap = el(app.doc, "div", "tablewrap");
  wrap.setAttribute("tabindex", "0");
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", `${TAB_LABELS[tab]} table`);
  const table = el(app.doc, "table", "runs-table");
  table.appendChild(el(app.doc, "caption", null, CAPTIONS[tab]));
  const head = el(app.doc, "tr");
  COLUMNS[tab].forEach((col) => {
    const th = el(app.doc, "th", null, col[0]);
    th.setAttribute("scope", "col");
    head.appendChild(th);
  });
  table.appendChild(el(app.doc, "thead")).appendChild(head);
  const body = table.appendChild(el(app.doc, "tbody"));
  rows.forEach((row) => {
    const selected = typeof row.id === "string" && row.id === selectedId;
    const tr = el(app.doc, "tr", selected ? "sel" : "");
    tr.appendChild(idCell(app, tab, row, selected, ui));
    COLUMNS[tab].slice(1).forEach((col) => tr.appendChild(textCell(app, "td", col[1](row))));
    body.appendChild(tr);
  });
  wrap.appendChild(table);
  return wrap;
}

function buildTabbar(app, tab, data, ui) {
  const bar = el(app.doc, "div", "tabbar");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Run groups");
  TABS.forEach((slug) => {
    const n = groupRows(data, slug).length;
    const btn = button(app, "tabbtn", `${TAB_LABELS[slug]} (${String(n)})`);
    if (slug === tab) btn.setAttribute("aria-current", "page");
    btn.addEventListener("click", () => goRuns(app, slug, null));
    ui.tabBtns[slug] = btn;
    bar.appendChild(btn);
  });
  return bar;
}

function buildIntro(app, tab, data) {
  const box = el(app.doc, "div");
  if (tab === "e1") {
    box.appendChild(el(app.doc, "p", "pill", capital(DATA_LABELS.replay)));
    box.appendChild(el(app.doc, "p", "empty", REPLAY_LINE));
    box.appendChild(el(app.doc, "p", "empty", fmtText((data.replay || {}).source_label)));
  } else {
    box.appendChild(el(app.doc, "p", "pill", capital(DATA_LABELS.run)));
  }
  const note = tab === "launch" ? `${NOTE_LINE} ${LAUNCH_NOTE}` : NOTE_LINE;
  box.appendChild(el(app.doc, "p", "empty note", note));
  return box;
}

// ---- The facts panel in the inspector ----

function addPair(app, list, label, value) {
  list.appendChild(el(app.doc, "dt", null, label));
  list.appendChild(el(app.doc, "dd", null, value));
}

function addItems(app, parent, heading, items) {
  parent.appendChild(el(app.doc, "h4", null, heading));
  const ul = el(app.doc, "ul", "steps");
  items.forEach((pair) => {
    const li = el(app.doc, "li");
    pair.forEach((text) => li.appendChild(el(app.doc, "span", null, text)));
    ul.appendChild(li);
  });
  parent.appendChild(ul);
}

// "Source: <path> (sha <7>). ..." The path shows only if generated_from lists it. Text, never a link.
function sourceLine(app, tab, id, data, sentence) {
  const want = SOURCE_PATHS[tab](id);
  const list = Array.isArray(data.generated_from) ? data.generated_from : [];
  const hit = list.find((g) => isObject(g) && g.path === want);
  let head = "Source: not listed";
  if (hit) {
    const sha = typeof hit.sha === "string" && /^[0-9a-f]{7,64}$/.test(hit.sha) ? hit.sha : "";
    head = `Source: ${want}` + (sha ? ` (sha ${sha.slice(0, 7)})` : "");
  }
  return el(app.doc, "p", "empty source", `${head}. ${sentence} ${SYNTHETIC_LINE}`);
}

function detailOf(data, run) {
  const key = typeof run.detail_ref === "string" ? run.detail_ref : run.id;
  return own(data.detail, key) && isObject(data.detail[key]) ? data.detail[key] : {};
}

function titleAndStatus(app, box, id, info) {
  box.appendChild(el(app.doc, "h3", "runtitle", fmtText(id)));
  box.appendChild(el(app.doc, "span", "pill " + info.cls, info.text));
}

function buildRunFacts(app, tab, run, data) {
  const box = el(app.doc, "div");
  const detail = detailOf(data, run);
  titleAndStatus(app, box, run.id, statusInfo(run.status));
  const facts = el(app.doc, "dl", "facts");
  addPair(app, facts, "Kind", kindText(run.kind));
  addPair(app, facts, "Start (UTC)", fmtTime(run.start));
  (Array.isArray(detail.facts) ? detail.facts : []).filter(isObject).forEach((f) => {
    addPair(app, facts, fmtText(f.label), fmtFact(f.value, f.unit));
  });
  box.appendChild(facts);
  const checks = (Array.isArray(detail.checks) ? detail.checks : []).filter(isObject);
  const count = (word) => checks.filter((c) => c.status === word).length;
  box.appendChild(el(app.doc, "h4", null, "Checks"));
  const summary = `${plural(checks.length, "check")}: ${count("pass")} pass, ${count("warn")} warn, ${count("fail")} fail`;
  box.appendChild(el(app.doc, "p", null, summary));
  const ul = el(app.doc, "ul", "checks");
  checks.forEach((c) => {
    const info = checkInfo(c.status);
    const li = el(app.doc, "li");
    li.appendChild(el(app.doc, "span", null, fmtText(c.name)));
    li.appendChild(el(app.doc, "span", info.cls, info.text));
    ul.appendChild(li);
  });
  box.appendChild(ul);
  const steps = Array.isArray(run.steps) ? run.steps.filter(isObject) : [];
  if (tab === "scale" && steps.length) {
    addItems(app, box, "Steps", steps.map((s) => [fmtText(s.state), fmtDuration(s.seconds)]));
  }
  box.appendChild(sourceLine(app, tab, run.id, data, `${capital(DATA_LABELS.run)}.`));
  return box;
}

function buildWindowFacts(app, win, data) {
  const box = el(app.doc, "div");
  const outcome = outcomeInfo(win);
  titleAndStatus(app, box, win.id, outcome);
  const answer = isObject(win.answer) ? win.answer : null;
  const facts = el(app.doc, "dl", "facts");
  addPair(app, facts, "From (UTC)", fmtTime(win.from));
  addPair(app, facts, "To (UTC)", fmtTime(win.to));
  addPair(app, facts, "Finding", findingText(win));
  addPair(app, facts, "Reported issuer", fmtText(answer ? answer.issuer : null));
  addPair(app, facts, "Reported type", fmtText(answer ? answer.type : null));
  box.appendChild(facts);
  const truth = (Array.isArray(win.truth) ? win.truth : []).map((t) => [
    truthParts(t).join(", ") || NOT_RECORDED,
  ]);
  addItems(app, box, "Truth", truth);
  box.appendChild(el(app.doc, "h4", null, "Answer note"));
  box.appendChild(el(app.doc, "p", null, fmtText(answer ? answer.note : null)));
  const steps = (Array.isArray(win.steps) ? win.steps : []).filter(isObject);
  const rows = steps.map((s) => {
    const n = isObject(s.result_summary) ? s.result_summary.row_count : null;
    return [`${fmtText(s.tool)}: ${fmtText(s.args_summary)}`, `${fmtInt(n)} rows`];
  });
  addItems(app, box, "Steps", rows);
  box.appendChild(sourceLine(app, "e1", win.id, data, `${REPLAY_LINE}.`));
  const open = button(app, "btn", "Open replay");
  open.id = "open-replay";
  if (typeof win.id === "string" && ID_RE.test(win.id)) {
    open.addEventListener("click", () => onOpenReplay(app, win.id));
  } else {
    open.disabled = true;
  }
  box.appendChild(open);
  return box;
}

function showFacts(app, node) {
  app.runFacts.textContent = "";
  app.runFacts.appendChild(node);
}

function renderFacts(app, tab, id, row) {
  if (!app.runFacts) return;
  if (id === null) {
    showFacts(app, el(app.doc, "p", "empty", RUN_FACTS_EMPTY));
  } else if (!row) {
    showFacts(app, el(app.doc, "p", "empty", NOT_IN_GROUP));
  } else {
    showFacts(app, tab === "e1" ? buildWindowFacts(app, row, app.data) : buildRunFacts(app, tab, row, app.data));
  }
}

// Builds the run explorer from the loaded data. wantFocus: the tab or the id changed inside runs.
function renderRuns(app, wantFocus) {
  const body = app.runsBody;
  body.textContent = "";
  if (app.loadState === "pending") {
    body.appendChild(el(app.doc, "p", "empty", `${NOT_BUILT}: ${TITLES.runs}.`));
    return;
  }
  if (app.loadState === "failed") {
    body.appendChild(el(app.doc, "p", "empty", NO_RUN_DATA));
    return;
  }
  const route = app.route;
  const tab = tabOf(route);
  const id = route && route.id ? route.id : null;
  const rows = groupRows(app.data, tab);
  const row = id === null ? null : rows.find((r) => r.id === id) || null;
  const ui = { tabBtns: {}, rowBtns: {} };
  body.appendChild(buildTabbar(app, tab, app.data, ui));
  body.appendChild(buildIntro(app, tab, app.data));
  if (rows.length) {
    body.appendChild(buildTable(app, tab, rows, row ? id : null, ui));
  } else {
    body.appendChild(el(app.doc, "p", "empty", NO_RUNS));
  }
  renderFacts(app, tab, id, row);
  const before = app.shown;
  app.shown = { tab, id };
  if (!wantFocus || !before) return;
  if (before.tab !== tab) {
    ui.tabBtns[tab].focus();
  } else if (before.id !== id) {
    const target = (row && ui.rowBtns[id]) || ui.tabBtns[tab];
    target.focus();
    // On a phone the table is hidden once the facts show: keep the focus on a visible button.
    if (app.doc.activeElement !== target) app.tabEvidence.focus();
  }
}

// ---- The replay player ----
// One frozen E1 window as chat items: the question, one tool card per recorded step, then the
// answer (or the stopped notice). Every number in the answer is checked against the loaded steps.

function stepsOf(win) {
  return (Array.isArray(win.steps) ? win.steps : []).filter(isObject).slice(0, MAX_STEPS);
}

// The rows as the data file lists them (the index of a row is the index in this array).
function rowsOf(step) {
  const rows = isObject(step.result_summary) ? step.result_summary.rows : null;
  return Array.isArray(rows) ? rows.slice(0, MAX_ROWS) : [];
}

function stepLabel(step) {
  return isNum(step.n) ? `t${fmtInt(step.n)}` : "t?";
}

// {step, index, col} for a citation that names a real cell holding the stated value; else null.
function resolveCite(win, item) {
  if (!isObject(item) || typeof item.cite !== "string") return null;
  const m = CITE_RE.exec(item.cite);
  if (!m) return null;
  const n = Number(m[1]);
  const index = Number(m[2]);
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(index)) return null;
  const step = stepsOf(win).find((s) => s.n === n);
  if (!step) return null;
  const row = rowsOf(step)[index];
  if (!isObject(row) || !own(row, m[3]) || !isNum(item.value) || row[m[3]] !== item.value) return null;
  return { step, index, col: m[3] };
}

// True if some tool result in the window names this issuer.
function issuerInEvidence(win, issuer) {
  if (typeof issuer !== "string") return false;
  return stepsOf(win).some((s) => rowsOf(s).some((r) => isObject(r) && r.issuer === issuer));
}

function numbersOf(win) {
  const list = isObject(win.answer) && Array.isArray(win.answer.numbers) ? win.answer.numbers : [];
  return list.filter(isObject).slice(0, MAX_NUMBERS);
}

function unsupportedCount(win) {
  return numbersOf(win).filter((n) => resolveCite(win, n) === null).length;
}

// The items of a replay, in order. The last one is the answer or the stopped notice.
function replayItems(win) {
  const items = [{ kind: "question" }];
  stepsOf(win).forEach((step, index) => items.push({ kind: "tool", step, index }));
  items.push({ kind: win.status === "stopped" ? "stopped" : "answer" });
  return items;
}

// One short sentence for the live region.
function itemSentence(win, item) {
  if (item.kind === "question") {
    return `Question: review the window from ${fmtTime(win.from)} to ${fmtTime(win.to)}.`;
  }
  if (item.kind === "tool") {
    const n = isObject(item.step.result_summary) ? item.step.result_summary.row_count : null;
    return `Tool call ${stepLabel(item.step)}: ${fmtText(item.step.tool)}, ${fmtInt(n)} rows.`;
  }
  if (item.kind === "stopped") return "The investigation stopped. No answer was given.";
  if (!isObject(win.answer)) return "No answer was recorded.";
  const bad = unsupportedCount(win);
  const tail = bad > 0 ? ` ${plural(bad, "number")} unsupported.` : "";
  if (win.answer.finding === true) return `Answer: a finding on issuer ${fmtText(win.answer.issuer)}.${tail}`;
  return `Answer: ${win.answer.finding === false ? "no finding" : "not recorded"}.${tail}`;
}

function say(app, sentence) {
  if (app.live) app.live.textContent = sentence;
}

function isReduced(win) {
  return Boolean(win.matchMedia) && win.matchMedia(REDUCED_QUERY).matches;
}

function cellText(value) {
  if (isNum(value)) return Number.isInteger(value) ? fmtInt(value) : String(value);
  return typeof value === "string" && value !== "" ? value : DASH;
}

function columnsOf(rows) {
  const cols = [];
  rows.forEach((row) => {
    if (!isObject(row)) return;
    Object.keys(row).forEach((key) => {
      if (COL_RE.test(key) && !cols.includes(key) && cols.length < MAX_COLS) cols.push(key);
    });
  });
  return cols;
}

// The evidence table of one tool result. hit = {index, col} marks the cited row and column.
function buildEvidence(app, step, hit) {
  const box = el(app.doc, "div");
  const rows = rowsOf(step);
  const cols = columnsOf(rows);
  box.appendChild(el(app.doc, "h3", "runtitle", `${stepLabel(step)} ${fmtText(step.tool)}`));
  box.appendChild(el(app.doc, "p", "empty", `Arguments: ${fmtText(step.args_summary)}`));
  if (!cols.length) {
    box.appendChild(el(app.doc, "p", "empty", "No rows were recorded for this tool call."));
    return box;
  }
  const wrap = el(app.doc, "div", "tablewrap");
  wrap.setAttribute("tabindex", "0");
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", `Rows of tool result ${stepLabel(step)}`);
  const table = el(app.doc, "table", "runs-table");
  table.appendChild(el(app.doc, "caption", null, `Rows returned by ${stepLabel(step)}.`));
  const head = el(app.doc, "tr");
  cols.forEach((col) => {
    const th = el(app.doc, "th", hit && hit.col === col ? "hit" : "", col);
    th.setAttribute("scope", "col");
    head.appendChild(th);
  });
  table.appendChild(el(app.doc, "thead")).appendChild(head);
  const body = table.appendChild(el(app.doc, "tbody"));
  rows.forEach((row, index) => {
    if (!isObject(row)) return;
    const onRow = Boolean(hit) && hit.index === index;
    const tr = el(app.doc, "tr", onRow ? "sel" : "");
    cols.forEach((col, i) => {
      const lit = onRow && hit.col === col;
      const cell = el(app.doc, i === 0 ? "th" : "td", lit ? "hit" : "");
      if (i === 0) cell.setAttribute("scope", "row");
      cell.appendChild(el(app.doc, "span", "clip", cellText(row[col])));
      tr.appendChild(cell);
    });
    body.appendChild(tr);
  });
  wrap.appendChild(table);
  box.appendChild(wrap);
  return box;
}

function showEvidence(app, step, hit) {
  if (!app.evidence) return;
  app.evidence.textContent = "";
  app.evidence.appendChild(buildEvidence(app, step, hit));
}

function resetEvidence(app) {
  if (!app.evidence) return;
  app.evidence.textContent = "";
  app.evidence.appendChild(el(app.doc, "p", "empty", EVIDENCE_EMPTY));
}

function setPressed(rp, chip) {
  rp.chips.forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
}

function onPhone(app) {
  return Boolean(app.win.matchMedia) && app.win.matchMedia(PHONE_QUERY).matches;
}

function onChipClick(app, chip, cite) {
  setPressed(app.rp, chip);
  showEvidence(app, cite.step, cite);
  if (onPhone(app)) selectTab(app, "evidence", true);
}

function buildToolCard(app, item) {
  const step = item.step;
  const bodyId = `tool-body-${String(item.index)}`;
  const box = el(app.doc, "div", "toolcard");
  const head = button(app, "toolhead");
  head.setAttribute("aria-expanded", "false");
  head.setAttribute("aria-controls", bodyId);
  head.appendChild(el(app.doc, "span", "toolname", stepLabel(step)));
  head.appendChild(el(app.doc, "span", "clip", fmtText(step.tool)));
  head.appendChild(el(app.doc, "span", "clip dim", fmtText(step.args_summary)));
  box.appendChild(head);
  const body = el(app.doc, "div", "toolbody");
  body.id = bodyId;
  body.hidden = true;
  const total = isObject(step.result_summary) ? step.result_summary.row_count : null;
  body.appendChild(el(app.doc, "p", "empty", `Arguments: ${fmtText(step.args_summary)}`));
  const kept = fmtInt(rowsOf(step).length);
  body.appendChild(el(app.doc, "p", "empty", `Rows returned: ${fmtInt(total)}. Rows kept in this replay: ${kept}.`));
  const show = button(app, "btn", "Show rows in evidence");
  show.addEventListener("click", () => {
    setPressed(app.rp, null);
    showEvidence(app, step, null);
    if (onPhone(app)) selectTab(app, "evidence", true);
  });
  body.appendChild(show);
  box.appendChild(body);
  head.addEventListener("click", () => {
    const open = head.getAttribute("aria-expanded") !== "true";
    head.setAttribute("aria-expanded", String(open));
    body.hidden = !open;
  });
  return box;
}

function buildAnswer(app, win) {
  const box = el(app.doc, "div", "msg answer");
  box.appendChild(el(app.doc, "p", "label", "Answer"));
  const answer = isObject(win.answer) ? win.answer : null;
  if (!answer) {
    box.appendChild(el(app.doc, "p", null, "No answer was recorded for this window."));
    return box;
  }
  box.appendChild(el(app.doc, "p", null, fmtText(answer.note)));
  const facts = el(app.doc, "dl", "facts");
  addPair(app, facts, "Finding", findingText(win));
  const issuer = fmtText(answer.issuer);
  const noEvidence = typeof answer.issuer === "string" && !issuerInEvidence(win, answer.issuer);
  addPair(app, facts, "Reported issuer", noEvidence ? `${issuer} (${UNSUPPORTED})` : issuer);
  addPair(app, facts, "Reported type", fmtText(answer.type));
  addPair(app, facts, "Reported start", fmtTime(answer.start));
  box.appendChild(facts);
  const nums = numbersOf(win);
  if (nums.length) {
    box.appendChild(el(app.doc, "h4", null, "Numbers in the answer"));
    const ul = el(app.doc, "ul", "numbers");
    nums.forEach((num, at) => {
      const li = el(app.doc, "li");
      li.appendChild(el(app.doc, "span", "clip", `${fmtText(num.label)}: ${cellText(num.value)}`));
      const cite = resolveCite(win, num);
      if (cite) {
        const chip = button(app, "chip btn", stepLabel(cite.step));
        chip.setAttribute("aria-pressed", "false");
        chip.setAttribute("aria-label", `Show evidence ${stepLabel(cite.step)} for number ${String(at + 1)}`);
        chip.addEventListener("click", () => onChipClick(app, chip, cite));
        app.rp.chips.push(chip);
        li.appendChild(chip);
      } else {
        li.appendChild(el(app.doc, "span", "unsupported", UNSUPPORTED));
      }
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }
  return box;
}

function buildStopped(app, win) {
  const box = el(app.doc, "div", "msg stopped");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Stopped window");
  const info = outcomeInfo(win);
  box.appendChild(el(app.doc, "p", "label", "Stopped"));
  box.appendChild(el(app.doc, "p", null, `The investigation stopped before an answer. Outcome: ${info.text}.`));
  return box;
}

function buildItem(app, item) {
  const win = app.rp.win;
  if (item.kind === "question") {
    const box = el(app.doc, "div", "msg ask");
    box.appendChild(el(app.doc, "p", "label", "Question"));
    box.appendChild(el(app.doc, "p", null, `Review the window from ${fmtTime(win.from)} to ${fmtTime(win.to)}.`));
    return box;
  }
  if (item.kind === "tool") return buildToolCard(app, item);
  if (item.kind === "stopped") return buildStopped(app, win);
  return buildAnswer(app, win);
}

function stopPlay(app) {
  const rp = app.rp;
  if (!rp) return;
  rp.playing = false;
  if (rp.timer !== null) app.win.clearTimeout(rp.timer);
  rp.timer = null;
}

function syncControls(app) {
  const rp = app.rp;
  const done = rp.shown >= rp.items.length;
  rp.play.disabled = rp.reduced || rp.playing || done;
  rp.pause.disabled = !rp.playing;
  rp.step.disabled = done;
  rp.showAll.disabled = done;
  rp.restart.disabled = rp.shown <= 1 && !rp.playing;
  const active = app.doc.activeElement;
  if (active && active.disabled) {
    const order = rp.playing ? [rp.pause, rp.step, rp.restart] : [rp.play, rp.step, rp.restart, rp.pause];
    const next = order.find((b) => !b.disabled);
    if (next) next.focus();
  }
}

function revealNext(app, announce) {
  const rp = app.rp;
  if (rp.shown >= rp.items.length) return;
  const item = rp.items[rp.shown];
  rp.thread.appendChild(buildItem(app, item));
  rp.shown += 1;
  if (announce) say(app, itemSentence(rp.win, item));
  if (rp.shown >= rp.items.length) stopPlay(app);
}

function tick(app, rp) {
  rp.timer = null;
  if (app.rp !== rp || !rp.playing) return;
  revealNext(app, true);
  if (rp.playing) rp.timer = app.win.setTimeout(() => tick(app, rp), STEP_MS);
  syncControls(app);
}

function onPlay(app) {
  const rp = app.rp;
  if (rp.reduced || rp.playing || rp.shown >= rp.items.length) return;
  rp.playing = true;
  revealNext(app, true);
  if (rp.playing) rp.timer = app.win.setTimeout(() => tick(app, rp), STEP_MS);
  syncControls(app);
}

function onPause(app) {
  stopPlay(app);
  say(app, "Paused.");
  syncControls(app);
}

function onStep(app) {
  stopPlay(app);
  revealNext(app, true);
  syncControls(app);
}

function onShowAll(app) {
  const rp = app.rp;
  stopPlay(app);
  while (rp.shown < rp.items.length) revealNext(app, false);
  say(app, `All ${plural(rp.items.length, "item")} shown.`);
  syncControls(app);
}

function onRestart(app) {
  const rp = app.rp;
  stopPlay(app);
  rp.thread.textContent = "";
  rp.chips.length = 0;
  rp.shown = 0;
  resetEvidence(app);
  revealNext(app, false);
  say(app, "Replay restarted.");
  syncControls(app);
}

function buildControls(app, rp) {
  const bar = el(app.doc, "div", "controls");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Replay controls");
  const make = (name, text, fn) => {
    const btn = button(app, "btn", text);
    btn.addEventListener("click", () => fn(app));
    rp[name] = btn;
    bar.appendChild(btn);
  };
  make("play", "Play", onPlay);
  make("pause", "Pause", onPause);
  make("step", "Step", onStep);
  make("restart", "Restart", onRestart);
  make("showAll", "Show all", onShowAll);
  return bar;
}

function renderLibrary(app, wantFocus) {
  const body = app.chatBody;
  const head = el(app.doc, "h2", "subtitle", "Incident library (synthetic)");
  head.setAttribute("tabindex", "-1");
  body.appendChild(head);
  body.appendChild(el(app.doc, "p", "empty", LIBRARY_LINE));
  const ul = el(app.doc, "ul", "lib");
  groupRows(app.data, "e1").forEach((win) => {
    const li = el(app.doc, "li");
    const id = typeof win.id === "string" ? win.id : null;
    const info = outcomeInfo(win);
    if (id !== null && ID_RE.test(id)) {
      const btn = button(app, "libbtn");
      btn.appendChild(el(app.doc, "span", "clip", id));
      btn.appendChild(el(app.doc, "span", "clip dim", truthText(win)));
      btn.addEventListener("click", () => onOpenReplay(app, id));
      li.appendChild(btn);
    } else {
      li.appendChild(el(app.doc, "span", "clip", fmtText(id)));
    }
    li.appendChild(el(app.doc, "span", "pill " + info.cls, info.text));
    ul.appendChild(li);
  });
  body.appendChild(ul);
  if (wantFocus) head.focus();
}

function renderWindow(app, win, wantFocus) {
  const body = app.chatBody;
  const rp = {
    win,
    items: replayItems(win),
    shown: 0,
    playing: false,
    timer: null,
    chips: [],
    reduced: isReduced(app.win),
  };
  app.rp = rp;
  const head = el(app.doc, "h2", "subtitle", `Replay of window ${fmtText(win.id)}`);
  head.setAttribute("tabindex", "-1");
  body.appendChild(head);
  body.appendChild(el(app.doc, "p", "empty", fmtText((app.data.replay || {}).source_label)));
  const back = button(app, "btn", "All windows");
  back.addEventListener("click", () => goChat(app, null));
  body.appendChild(back);
  body.appendChild(buildControls(app, rp));
  if (rp.reduced) body.appendChild(el(app.doc, "p", "empty", REDUCED_NOTE));
  rp.thread = el(app.doc, "div", "thread");
  body.appendChild(rp.thread);
  if (rp.reduced) {
    while (rp.shown < rp.items.length) revealNext(app, false);
    say(app, `All ${plural(rp.items.length, "item")} shown.`);
  } else {
    revealNext(app, false);
  }
  syncControls(app);
  if (wantFocus) head.focus();
}

// Builds the chat view: the library, or the player of one window. wantFocus: the id changed.
function renderChat(app, wantFocus) {
  stopPlay(app);
  app.rp = null;
  const route = app.route;
  if (!route || route.view !== "chat") return;
  const body = app.chatBody;
  body.textContent = "";
  resetEvidence(app);
  say(app, "");
  if (app.loadState === "pending") {
    body.appendChild(el(app.doc, "p", "empty", LOADING_WINDOWS));
  } else if (app.loadState === "failed") {
    body.appendChild(el(app.doc, "p", "empty", NO_RUN_DATA));
  } else if (route.id === null) {
    renderLibrary(app, wantFocus);
  } else {
    const win = findRow(app.data, "e1", route.id);
    if (win) {
      renderWindow(app, win, wantFocus);
    } else {
      body.appendChild(el(app.doc, "p", "empty", NOT_A_WINDOW));
      renderLibrary(app, wantFocus);
    }
  }
}

// The one place that writes a runs hash. The tab comes from the fixed list; the id passes
// ID_RE and names a row in the loaded data. Anything else writes nothing.
function goRuns(app, tab, id) {
  if (!TABS.includes(tab)) return false;
  let target = "#/runs/" + tab;
  if (id !== null && id !== undefined) {
    if (typeof id !== "string" || !ID_RE.test(id) || !findRow(app.data, tab, id)) return false;
    target += "/" + id;
  }
  app.win.location.hash = target;
  return true;
}

// The one place that writes a chat hash. The id passes ID_RE and names a window in the loaded data.
function goChat(app, id) {
  let target = CHAT_HASH;
  if (id !== null && id !== undefined) {
    if (typeof id !== "string" || !ID_RE.test(id) || !findRow(app.data, "e1", id)) return false;
    target += "/" + id;
  }
  app.win.location.hash = target;
  return true;
}

function onOpenReplay(app, id) {
  if (!goChat(app, id)) return;
  selectTab(app, "chat", false);
}

function onRowClick(app, tab, id) {
  if (!goRuns(app, tab, id)) return;
  const phone = app.win.matchMedia && app.win.matchMedia(PHONE_QUERY).matches;
  if (phone) selectTab(app, "evidence", false);
}

function applyRoute(app, route, moveFocus) {
  app.route = route;
  app.viewChat.hidden = route.view !== "chat";
  app.viewRuns.hidden = route.view !== "runs";
  app.navChat.setAttribute("aria-current", route.view === "chat" ? "page" : "false");
  app.navRuns.setAttribute("aria-current", route.view === "runs" ? "page" : "false");
  app.title.textContent = TITLES[route.view];
  app.tabChat.textContent = route.view === "runs" ? "Runs" : "Conversation";
  if (moveFocus) app.title.focus();
}

// Reads the hash. An unknown hash is replaced by #/chat without a new history entry.
// A view change moves the focus to the heading; a tab or id change inside runs moves it in renderRuns.
function onHash(app, moveFocus) {
  const before = app.route;
  let route = parseHash(app.win.location.hash);
  if (!route) {
    route = parseHash(CHAT_HASH);
    try {
      app.win.history.replaceState(null, "", CHAT_HASH);
    } catch {
      app.win.location.hash = CHAT_HASH;
    }
  }
  const sameView = Boolean(before) && before.view === route.view;
  applyRoute(app, route, moveFocus && !sameView);
  renderRuns(app, moveFocus && sameView && route.view === "runs");
  renderChat(app, moveFocus && sameView && route.view === "chat");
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

// Registers /console/sw.js with the scope of the console folder. A failure changes nothing: the
// page works without a worker. It does not run in a browser without the API.
function registerWorker(win) {
  const nav = win.navigator;
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== "function") return null;
  return nav.serviceWorker.register("sw.js", { scope: "./" }).catch(() => null);
}

// Wires the page. Returns the app object and `ready`, which settles when the data load ends.
function init(doc, win, fetchFn) {
  const get = (id) => doc.getElementById(id);
  const app = {
    doc,
    win,
    data: null,
    route: null,
    shown: null,
    loadState: "pending",
    root: get("app"),
    title: get("view-title"),
    viewChat: get("view-chat"),
    viewRuns: get("view-runs"),
    chatBody: get("chat-body"),
    runsBody: get("runs-body"),
    runFacts: get("run-facts"),
    evidence: get("evidence"),
    live: get("replay-live"),
    rp: null,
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

  onHash(app, false);
  const ready = loadData(doc, fetchFn).then((data) => {
    app.data = data;
    app.loadState = data ? "ok" : "failed";
    if (!data) app.loadFailed.hidden = false;
    renderRuns(app, false);
    renderChat(app, false);
    return data;
  });
  return { app, ready };
}

function start() {
  init(document, window, window.fetch.bind(window));
  window.addEventListener("load", () => registerWorker(window));
}

if (typeof document !== "undefined") {
  start();
}
if (typeof module !== "undefined") {
  module.exports = {
    DATA_NAME_RE,
    DATA_LABELS,
    THEME_KEY,
    ID_RE,
    TABS,
    STATUS_TEXT,
    KIND_TEXT,
    RUN_FACTS_EMPTY,
    el,
    fmtText,
    fmtInt,
    fmtDuration,
    fmtUsd,
    fmtGb,
    fmtTime,
    fmtFact,
    statusInfo,
    kindText,
    dqText,
    outcomeInfo,
    findingText,
    truthText,
    groupRows,
    goRuns,
    goChat,
    resolveCite,
    renderChat,
    replayItems,
    itemSentence,
    issuerInEvidence,
    renderRuns,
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
    registerWorker,
    init,
  };
}
