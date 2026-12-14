// The Email page: scan the inbox of the Google account connected to the user's Claude (the
// claude.ai Gmail connector) for private equity outreach. There is no sign-in here: Claude Code
// (`claude`, on the user's Claude plan) already holds the connection, and the app never sees a
// Google password or token.
//
// Claude Code may use only the connector's search and read tools (no built-in tools, nothing that
// sends, labels or deletes). A scan first lists the matching threads (searches over day windows,
// ids only, lib/emailScan), then has Claude Code read them 20 at a time and say which are
// outreach, newest first, until all are read, the limit is reached or the user stops. Results
// stay in memory.
const { dialog, BrowserWindow } = require("electron");
const fs = require("node:fs");
const settings = require("./settings.service");
const crm = require("./crm.service");
const { claudeCommand, runClaude, runClaudeText } = require("./tools/claudeCode.runner");
const {
  GMAIL_READ_TOOLS, PAGE_SIZE, LIST_SCHEMA, BATCH_SCHEMA, SYSTEM, SEARCHES_PER_RUN, connectorState, dayStart,
  firstSearches, listPrompt, cleanList, readPrompt, cleanBatch, idTime, resultsCsv, crmContacts, crmContactsCsv,
} = require("../lib/emailScan");

// Headless Claude Code starts before claude.ai connectors finish connecting unless told to wait.
const CONNECTOR_ENV = { MCP_CONNECTION_NONBLOCKING: "false" };
const RUN_TIMEOUT_MS = 10 * 60_000;
const CHECK_TTL_MS = 5 * 60_000;

/** { state: "connected"|"needs-auth"|"failed"|"missing"|"no-claude", error, checkedAt } */
let connector = null;
let checking = null;
/** { running, stopping, phase, pages, threads, error, finishedAt, account, results } */
let scan = { running: false, results: [] };
let child = null;

function send(payload) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("email:progress", payload);
}

/** Ask Claude Code whether the Gmail connector is there and connected (cached for 5 minutes). */
async function checkConnector({ force = false } = {}) {
  if (!force && connector && Date.now() - connector.checkedAt < CHECK_TTL_MS) return connector;
  checking ??= (async () => {
    try {
      const claude = await claudeCommand();
      const out = await runClaudeText(claude, ["mcp", "list"], { env: CONNECTOR_ENV, timeoutMs: 120_000 });
      connector = { state: connectorState(out), error: null, checkedAt: Date.now() };
    } catch (e) {
      connector = { state: "no-claude", error: e.message, checkedAt: Date.now() };
    } finally {
      checking = null;
    }
    return connector;
  })();
  return checking;
}

const scanView = () => ({
  running: !!scan.running, stopping: !!scan.stopping, phase: scan.phase ?? null,
  pages: scan.pages ?? 0, threads: scan.threads ?? 0, found: scan.results?.length ?? 0,
  limit: scan.limit ?? null, error: scan.error ?? null, finishedAt: scan.finishedAt ?? null,
  account: scan.account ?? null, fullDays: scan.fullDays ?? [], unsearched: scan.unsearched ?? [], listed: scan.listed ?? 0, toRead: scan.toRead ?? 0,
});

/** What the page shows: the connector's state and the scan. */
async function status({ recheck = false } = {}) {
  const c = await checkConnector({ force: recheck });
  return { connector: c.state, connectorError: c.error, account: scan.account ?? null, scan: scanView() };
}

/** One Claude Code run with the connector's read tools only. */
function runConnector(claude, prompt, schema) {
  const model = settings.get().claudeCodeModel;
  return runClaude(claude, {
    prompt,
    env: CONNECTOR_ENV,
    timeoutMs: RUN_TIMEOUT_MS,
    onChild: (c) => { child = c; c.on("close", () => { if (child === c) child = null; }); },
    isStopping: () => scan.stopping,
    args: [
      "--json-schema", JSON.stringify(schema),
      "--system-prompt", SYSTEM,
      // No built-in tools (files, shell, web). Of the connectors, only Gmail search and read;
      // anything else is refused without asking (dontAsk, no permission prompts).
      "--tools", "",
      "--allowedTools", GMAIL_READ_TOOLS.join(","),
      "--permission-mode", "dontAsk", "--permission-prompts", "none",
      "--restricted", "--disable-slash-commands", "--no-session-persistence",
      ...(model ? ["--model", model] : []),
    ],
  });
}

async function ask(claude, prompt, schema) {
  const reply = await runConnector(claude, prompt, schema);
  if (scan.stopping) return null;
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

/**
 * Step 1: every matching thread id, newest first (a Gmail id carries its first message's time).
 * Searches that filled a page come back split in two and are searched again.
 */
async function listThreads(claude) {
  const ids = new Set();
  const retried = new Set();
  let pending = firstSearches(dayStart(Date.now(), 1)); // up to tomorrow: today included
  while (pending.length && !scan.stopping) {
    const batch = pending.slice(0, SEARCHES_PER_RUN);
    pending = pending.slice(SEARCHES_PER_RUN);
    scan.phase = `Finding matching threads (${ids.size.toLocaleString()} so far)…`;
    send(scanView());
    const answer = await ask(claude, listPrompt(batch), LIST_SCHEMA);
    if (!answer) break;
    const got = cleanList(answer, batch);
    if (got.missing.length === batch.length) throw new Error("Claude Code didn't return the search results.");
    for (const id of got.ids) ids.add(id);
    scan.fullDays.push(...got.fullDays);
    scan.listed = ids.size;
    // A search Claude left out is asked once more, then counted as not searched.
    const again = got.missing.filter((q) => !retried.has(q.key));
    for (const q of got.missing) {
      if (retried.has(q.key)) scan.unsearched.push(`${q.after}–${q.before}`);
      else retried.add(q.key);
    }
    pending = [...got.split, ...again, ...pending];
  }
  return [...ids].sort((a, b) => (idTime(b) ?? 0) - (idTime(a) ?? 0));
}

function connectorMessage(state) {
  if (state === "needs-auth") return "Claude's Gmail connector needs signing in again: open claude.ai → Settings → Connectors → Gmail and reconnect it.";
  if (state === "missing") return "Claude has no Gmail connector. Add it in claude.ai → Settings → Connectors → Gmail, with the Google account to scan.";
  return "Claude Code couldn't reach the Gmail connector. Check that `claude` is signed in with your claude.ai account, then check again.";
}

/**
 * Scan the inbox, page by page, as Gmail returns them.
 * limit: the most threads to read (0 or empty: the whole inbox).
 */
async function start({ limit = 0 } = {}) {
  if (scan.running) throw new Error("A scan is already running.");
  const c = await checkConnector(); // the last check (5 minutes); a dropped connector fails in the run
  if (c.state === "no-claude") throw new Error(c.error);
  if (c.state !== "connected") throw new Error(connectorMessage(c.state));
  const claude = await claudeCommand();
  const max = Math.max(0, Math.floor(Number(limit)) || 0);
  scan = { running: true, stopping: false, phase: "Searching the inbox…", pages: 0, threads: 0, limit: max || null, results: [], fullDays: [], unsearched: [], listed: 0, toRead: 0, error: null, account: scan.account ?? null };
  send(scanView());
  (async () => {
    const seen = new Set();
    try {
      const all = await listThreads(claude);
      const todo = max ? all.slice(0, max) : all;
      scan.listed = all.length;
      scan.toRead = todo.length;
      for (let i = 0; i < todo.length && !scan.stopping; i += PAGE_SIZE) {
        scan.phase = `Reading threads ${i + 1}–${Math.min(i + PAGE_SIZE, todo.length)} of ${todo.length}…`;
        send(scanView());
        const batch = todo.slice(i, i + PAGE_SIZE);
        const answer = await ask(claude, readPrompt(batch), BATCH_SCHEMA);
        if (!answer) break;
        const page = cleanBatch(answer, seen, scan.account);
        scan.account = page.account;
        scan.pages++;
        scan.threads += batch.length;
        scan.results.push(...page.rows);
        send(scanView());
      }
      scan.phase = scan.stopping ? "Stopped." : "Done.";
    } catch (e) {
      scan.error = e.message;
      scan.phase = "Failed.";
    } finally {
      scan.results.sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));
      scan.running = false;
      scan.stopping = false;
      scan.finishedAt = new Date().toISOString();
      send(scanView());
    }
  })();
  return scanView();
}

function stop() {
  if (!scan.running) return scanView();
  scan.stopping = true;
  child?.kill();
  send(scanView());
  return scanView();
}

/** Forget the results. */
function clear() {
  if (scan.running) throw new Error("Stop the scan first.");
  scan = { running: false, results: [], account: scan.account };
  send(scanView());
  return scanView();
}

/** A page of results: level "likely" | "possible" | "" (both), text search. */
function results({ level = "", text = "", limit = 200, offset = 0 } = {}) {
  const q = String(text).trim().toLowerCase();
  const rows = scan.results.filter((r) => (!level || r.level === level) &&
    (!q || [r.fromName, r.fromEmail, r.firm, r.subject, r.snippet].some((v) => String(v ?? "").toLowerCase().includes(q))));
  return {
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    counts: { likely: scan.results.filter((r) => r.level === "likely").length, possible: scan.results.filter((r) => r.level === "possible").length },
  };
}

/** One result. */
const message = (uid) => scan.results.find((r) => r.uid === uid) ?? null;

/** Save the (filtered) results as CSV. */
async function exportCsv(win, q) {
  const { rows } = results({ ...q, limit: Number.MAX_SAFE_INTEGER });
  if (!rows.length) throw new Error("No results to export.");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `pe-outreach-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, resultsCsv(rows));
  return { filePath, count: rows.length };
}

/**
 * The outreach senders as CRM contacts (name, email, phone, company, type), one per sender, each
 * checked by email against the contacts downloaded from the CRM. Nothing is sent to the CRM here.
 */
function crmContactList() {
  const list = crm.contacts({ limit: Number.MAX_SAFE_INTEGER }).rows;
  const contacts = crmContacts(scan.results, list);
  return {
    contacts,
    crmLoaded: list.length > 0,
    counts: {
      new: contacts.filter((c) => c.status === "new").length,
      incomplete: contacts.filter((c) => c.status === "incomplete").length,
      inCrm: contacts.filter((c) => c.status === "in-crm").length,
    },
  };
}

/** Save the contacts not yet in the CRM as CSV with the CRM's field names. */
async function exportCrmContacts(win) {
  const rows = crmContactList().contacts.filter((c) => c.status !== "in-crm");
  if (!rows.length) throw new Error("No new contacts to export: every sender found is already in the CRM.");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `pe-outreach-contacts-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, crmContactsCsv(rows));
  return { filePath, count: rows.length };
}

/** The tag every contact added from here carries, so they can be found in the CRM. */
const CRM_TAG = "PE outreach";

/**
 * Add senders found to the CRM signed in to. `contacts`: [{ email, contact_name, phone,
 * company_name, contact_type }] as reviewed on the page; each email must be one of the senders
 * found. Ones already in the CRM are left alone.
 */
async function addToCrm({ contacts = [], confirmLive = false } = {}) {
  const found = new Map(crmContactList().contacts.map((c) => [c.email, c]));
  const picked = contacts.filter((c) => found.has(String(c?.email ?? "").trim().toLowerCase()));
  if (!picked.length) throw new Error("Choose at least one sender to add.");
  return crm.createContacts({ contacts: picked, tags: [CRM_TAG], confirmLive });
}

const isRunning = () => !!scan.running;

module.exports = { status, start, stop, clear, results, message, exportCsv, crmContactList, exportCrmContacts, addToCrm, isRunning };
