// The Contacts research agent: for the contacts in the current list, Claude Code (the `claude`
// command, on the user's Claude plan) searches the web by company name for a missing email or
// phone and suggests a contact type from the CRM's deal history, notes and the company. Nothing
// is saved here: suggestions wait for the user's review, then crm.pushChanges saves the approved
// ones. The run's state is sent to the window as "research:update" events.
const { BrowserWindow } = require("electron");
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { SCRIPTS_DIR } = require("../config");
const crm = require("./crm.service");
const settings = require("./settings.service");
const {
  RESULT_SCHEMA, SYSTEM, companyOf, researchCandidates, typeFromHistory, researchPrompt,
  suggestionsFrom, parseClaudeReply, cleanApproval,
} = require("../lib/contactResearch");

const MAX_CONTACTS = 200;
const PARALLEL = 2; // Claude Code runs at once
const TIMEOUT_MS = 5 * 60_000;

/** { running, stopping, error, startedAt, items: [{ id, name, company, needs, status, suggestions, error }] } */
let state = { running: false, stopping: false, error: null, items: [] };
const children = new Set();

const view = () => ({ ...state, items: state.items.map((i) => ({ ...i })) });
function publish() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("research:update", view());
}

let agentModule;
/** The `claude` command, found the same way the Blue Book agent finds it. */
async function claudeCommand() {
  agentModule ??= await import(pathToFileURL(path.join(SCRIPTS_DIR, "bluebook-agent.mjs")).href);
  const found = agentModule.findClaudeCode();
  if (!found) throw new Error("Claude Code is not installed (the `claude` command was not found). Install it from claude.com/claude-code, or set CLAUDE_PATH.");
  return found;
}

/** One Claude Code run: web search only, answer in RESULT_SCHEMA. */
function askClaude(claude, prompt) {
  const model = settings.get().claudeCodeModel;
  const args = [
    ...claude.pre, "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(RESULT_SCHEMA),
    "--tools", "WebSearch,WebFetch",
    "--allowedTools", "WebSearch,WebFetch",
    "--system-prompt", SYSTEM,
    "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
    ...(model ? ["--model", model] : []),
  ];
  // Without an API key in its environment, Claude Code uses the plan the user signed in with.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  let cmd = claude.cmd;
  if (claude.pre.length) {
    // Installed with npm: its cli.js runs on Node, or on this app's Electron acting as Node.
    cmd = settings.get().nodePath || process.execPath;
    if (cmd === process.execPath) env.ELECTRON_RUN_AS_NODE = "1";
  } else {
    delete env.ELECTRON_RUN_AS_NODE;
  }
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: os.tmpdir(), env, windowsHide: true });
    children.add(child);
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ ok: false, fatal: true, error: `Could not start Claude Code: ${e.message}` });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      children.delete(child);
      if (state.stopping) return resolve({ ok: false, fatal: false, error: "Stopped." });
      if (signal) return resolve({ ok: false, fatal: false, error: "Claude Code took longer than 5 minutes." });
      resolve(parseClaudeReply(out, err, code));
    });
    child.stdin.end(prompt);
  });
}

/** Research one contact; updates its item. Returns false when the whole run must stop. */
async function researchOne(claude, item, c) {
  item.status = "researching";
  publish();
  let history = null;
  try {
    history = await crm.dealHistory(c.id);
  } catch (e) {
    item.note = `Deal history unavailable: ${e.message}`;
  }
  const ruleType = typeFromHistory(history);
  const askInfo = item.needs.email || item.needs.phone;
  // A type the deal history settles needs no web search.
  const askType = item.needs.type && !ruleType;
  let answer = null;
  if (askInfo || askType) {
    const reply = await askClaude(claude, researchPrompt(c, history, { ...item.needs, type: askType }));
    if (!reply.ok) {
      item.status = "error";
      item.error = reply.error;
      publish();
      if (reply.fatal) state.error = reply.error;
      return !reply.fatal;
    }
    answer = reply.value;
  }
  item.suggestions = suggestionsFrom(c, item.needs, answer, ruleType);
  item.confidence = answer?.confidence ?? (ruleType ? "high" : null);
  item.status = item.suggestions.length ? "done" : "nothing";
  publish();
  return true;
}

/**
 * Start researching the contacts that match the Contacts page's search and type filter.
 * options: { text, type, fillMissing, fixTypes, limit }
 */
async function start({ text = "", type = "", fillMissing = true, fixTypes = true, skipEdited = true, limit = 10 } = {}) {
  if (state.running) throw new Error("The research agent is already running.");
  if (!fillMissing && !fixTypes) throw new Error("Choose what the agent should do.");
  const n = Math.max(1, Math.min(MAX_CONTACTS, Math.floor(Number(limit)) || 10));
  const claude = await claudeCommand();
  const list = crm.contacts({ text, type, limit: Number.MAX_SAFE_INTEGER }).rows;
  if (!list.length) throw new Error("No contacts in the current list. Sync, or change the search.");
  // Contacts a person already edited in the CRM are left alone.
  const edited = skipEdited ? await crm.editedContacts() : null;
  const skip = new Set(edited?.keys() ?? []);
  const skippedEdited = list.filter((c) => skip.has(c.id)).length;
  const picked = researchCandidates(list, { fillMissing, fixTypes, limit: n, skip });
  if (!picked.length) {
    throw new Error(`Nothing to research in the current list: contacts without a name or a company${skipEdited ? ", and ones already edited in the CRM," : ""} are skipped.`);
  }
  state = {
    running: true, stopping: false, error: null, startedAt: new Date().toISOString(),
    // How many in the list were left out as already edited; null when the CRM can't say.
    skippedEdited: skipEdited ? (edited ? skippedEdited : null) : undefined,
    items: picked.map(({ contact: c, needs }) => ({
      id: c.id, name: c.contact_name ?? "", company: companyOf(c), needs, status: "queued", suggestions: [], error: null,
    })),
  };
  publish();
  (async () => {
    const queue = [...state.items];
    const worker = async () => {
      for (let item; !state.stopping && !state.error && (item = queue.shift());) {
        const c = crm.contact(item.id);
        if (!c) { item.status = "error"; item.error = "No longer downloaded."; continue; }
        try {
          await researchOne(claude, item, c);
        } catch (e) {
          item.status = "error";
          item.error = e.message;
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    for (const i of state.items) if (i.status === "queued" || i.status === "researching") i.status = "skipped";
    state.running = false;
    state.stopping = false;
    publish();
  })();
  return view();
}

function stop() {
  if (!state.running) return view();
  state.stopping = true;
  for (const child of children) child.kill();
  publish();
  return view();
}

/**
 * Save the approved suggestions: approvals = [{ id, fields: { email?, phone?, contact_type? } }]
 * to `environment`; Live needs confirmLive. Each saved field is marked on its item.
 */
async function apply({ environment, approvals, confirmLive = false, email, password }) {
  if (state.running) throw new Error("Wait for the research agent to finish, or stop it.");
  const changes = (approvals ?? [])
    .map(({ id, fields }) => ({ id, fields: cleanApproval(fields) }))
    .filter((c) => Object.keys(c.fields).length);
  if (!changes.length) throw new Error("Approve at least one suggestion first.");
  const res = await crm.pushChanges({ environment, changes, confirmLive, email, password });
  for (const r of res.results) {
    const item = state.items.find((i) => i.id === r.id);
    if (!item) continue;
    const fields = changes.find((c) => c.id === r.id)?.fields ?? {};
    item.saved = { ...(item.saved ?? {}), [res.environment]: r.ok ? Object.keys(fields) : null };
    item.saveError = r.ok ? null : r.error;
  }
  publish();
  return res;
}

const status = () => view();

/** Clear the finished run (its suggestions are dropped). */
function clear() {
  if (state.running) throw new Error("Stop the research agent first.");
  state = { running: false, stopping: false, error: null, items: [] };
  publish();
  return view();
}

module.exports = { start, stop, apply, status, clear };
