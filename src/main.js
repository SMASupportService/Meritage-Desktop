// Electron main process: runs the Blue Book scripts (bluebook/, compiled to out/bluebook/ by
// scripts/build-bluebook.mjs) as child processes and reads their PostgreSQL database for the
// Companies view.
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const pg = require("pg");

const DEFAULT_DB_URL = "postgres://postgres@localhost:5432/bluebook";
const DEFAULT_OLLAMA_HOST = "http://localhost:11434";
const DEFAULT_QWEN_MODEL = "qwen3.5:9b";
const SECRETS = ["apiKey", "ollamaApiKey"]; // saved encrypted as <name>Enc
const SCRIPTS_DIR = path.join(__dirname, "..", "out", "bluebook");
const PROVIDERS = ["claude", "claude-code", "qwen"];
const provider = (p) => (PROVIDERS.includes(p) ? p : "claude-code");

// ---------- settings ----------

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");

function defaultSettings() {
  return {
    databaseUrl: DEFAULT_DB_URL,
    nodePath: "", // empty = use the Node.js built into Electron
    apiKey: "", // stored encrypted with the OS keychain (safeStorage) when available
    // research agent: "claude" (Anthropic API, per-use cost), "claude-code" (the `claude` command on
    // the user's Claude plan) or "qwen" (local Ollama)
    agentProvider: "claude-code",
    claudeCodeModel: "", // empty = the plan's default model
    qwenSearch: "ollama", // "ollama" (Ollama's search API, free key) or "free" (DuckDuckGo / Brave pages, small batches)
    ollamaHost: DEFAULT_OLLAMA_HOST,
    qwenModel: DEFAULT_QWEN_MODEL,
    ollamaApiKey: "", // for Ollama's web search API; stored encrypted like apiKey
  };
}

function loadSettings() {
  const s = defaultSettings();
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    Object.assign(s, saved);
    delete s.bluebookPath; // older versions ran an outside Blue Book folder
    for (const k of SECRETS) {
      if (saved[`${k}Enc`]) s[k] = safeStorage.decryptString(Buffer.from(saved[`${k}Enc`], "base64"));
    }
  } catch { /* first run or unreadable: use defaults */ }
  for (const k of SECRETS) delete s[`${k}Enc`];
  return s;
}

function saveSettings(s) {
  const out = { databaseUrl: s.databaseUrl, nodePath: s.nodePath, agentProvider: s.agentProvider,
    ollamaHost: s.ollamaHost, qwenModel: s.qwenModel, qwenSearch: s.qwenSearch, claudeCodeModel: s.claudeCodeModel };
  for (const k of SECRETS) {
    if (!s[k]) continue;
    if (!safeStorage.isEncryptionAvailable()) throw new Error("OS encryption is unavailable; set the key in your environment instead.");
    out[`${k}Enc`] = safeStorage.encryptString(s[k]).toString("base64");
  }
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(out, null, 2));
  settings = loadSettings();
  resetPool();
}

let settings;

// ---------- running scripts ----------

/** The node binary and env used to run the compiled Blue Book scripts. */
function nodeCommand(extraEnv = {}) {
  const env = { ...process.env, DATABASE_URL: settings.databaseUrl || DEFAULT_DB_URL, FORCE_COLOR: "0", ...extraEnv };
  if (settings.apiKey) env.ANTHROPIC_API_KEY = settings.apiKey;
  if (settings.ollamaApiKey) env.OLLAMA_API_KEY = settings.ollamaApiKey;
  env.AGENT_PROVIDER = provider(settings.agentProvider);
  env.QWEN_SEARCH = settings.qwenSearch === "free" ? "free" : "ollama";
  if (settings.claudeCodeModel) env.CLAUDE_CODE_MODEL = settings.claudeCodeModel;
  env.OLLAMA_HOST = settings.ollamaHost || DEFAULT_OLLAMA_HOST;
  env.QWEN_MODEL = settings.qwenModel || DEFAULT_QWEN_MODEL;
  if (settings.nodePath) return { cmd: settings.nodePath, env };
  return { cmd: process.execPath, env: { ...env, ELECTRON_RUN_AS_NODE: "1" } };
}

function checkScripts() {
  const missing = ["bluebook-search.mjs", "bluebook-agent.mjs"].filter((f) => !fs.existsSync(path.join(SCRIPTS_DIR, f)));
  if (missing.length) {
    throw new Error(`Blue Book scripts not built (missing ${missing.join(", ")}). Run "npm run build:bluebook".`);
  }
}

const num = (v) => (v === "" || v == null ? null : String(Math.max(0, Math.floor(Number(v)))));

/** Build the script and arguments for a job. Only these known jobs can be run. */
function buildJob(job, o = {}) {
  const search = "bluebook-search.mjs";
  const args = [];
  const opt = (flag, v) => { const n = num(v); if (n !== null) args.push(flag, n); };
  switch (job) {
    case "setup":
      return [search, "--setup"];
    case "search": {
      if (!o.location?.trim() || !o.trades?.trim()) throw new Error("Location and trades are both required.");
      args.push("--location", o.location.trim(), "--trades", o.trades.trim());
      if (o.details) args.push("--details");
      opt("--max-pages", o.maxPages);
      opt("--delay", o.delay);
      return [search, ...args];
    }
    case "details":
      args.push("--fill-details");
      opt("--limit", o.limit);
      opt("--delay", o.delay);
      return [search, ...args];
    case "emails":
      args.push("--emails");
      if (o.recheck) args.push("--recheck");
      opt("--limit", o.limit);
      opt("--delay", o.delay);
      return [search, ...args];
    case "agent":
      if (o.recheck) args.push("--recheck");
      opt("--limit", o.limit);
      opt("--concurrency", o.concurrency);
      return ["bluebook-agent.mjs", ...args];
    default:
      throw new Error(`Unknown job "${job}".`);
  }
}

let running = null; // { child, job }

function send(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload);
}

function startJob(job, options) {
  checkScripts();
  const script = buildJob(job, options);
  const { cmd, env } = nodeCommand();
  return runProcess(job, cmd, script, { cwd: SCRIPTS_DIR, env }, `${job}: ${script.join(" ")}`);
}

/** Runs one process at a time, streaming its output to the log. `shown` is what the log says it runs. */
function runProcess(job, cmd, args, opts, shown) {
  if (running) throw new Error(`"${running.job}" is still running. Stop it first.`);
  const child = spawn(cmd, args, { ...opts, windowsHide: true });
  running = { child, job };
  send("job:output", { stream: "info", text: `> ${shown}\n` });
  child.stdout.setEncoding("utf8").on("data", (text) => send("job:output", { stream: "stdout", text }));
  child.stderr.setEncoding("utf8").on("data", (text) => send("job:output", { stream: "stderr", text }));
  child.on("error", (e) => send("job:output", { stream: "stderr", text: `Could not start: ${e.message}\n` }));
  child.on("close", (code, signal) => {
    running = null;
    send("job:exit", { job, code, signal });
  });
  return { job };
}

function stopJob() {
  if (!running) return;
  const { pid } = running.child;
  // On Windows kill the whole tree; pg may leave the process waiting otherwise.
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {});
  else running.child.kill("SIGTERM");
}

/** Trade, region and location-group tables, read straight from the Blue Book search script. */
function loadMeta() {
  checkScripts();
  const { cmd, env } = nodeCommand();
  const url = pathToFileURL(path.join(SCRIPTS_DIR, "bluebook-search.mjs")).href;
  const code =
    `import(${JSON.stringify(url)}).then((m) => console.log(JSON.stringify({` +
    "regions: m.REGIONS, trades: m.TRADES, tradeGroups: Object.keys(m.TRADE_GROUPS)," +
    "states: m.STATES, areas: Object.keys(m.US_AREAS) })))";
  return new Promise((resolve, reject) => {
    execFile(cmd, ["-e", code], { cwd: SCRIPTS_DIR, env, windowsHide: true, timeout: 60_000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr.trim() || err.message));
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error("Could not read trade and region lists.")); }
      });
  });
}

// ---------- required tools (PostgreSQL) ----------

const PG_VERSION = "17";
const BREW_PATHS = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]; // Apple Silicon, Intel

const findBrew = () => BREW_PATHS.find((p) => fs.existsSync(p)) ?? null;
// winget.exe is an app alias that fs.existsSync can't follow, so look for the link itself.
const hasWinget = () => {
  try { return !!fs.lstatSync(path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe")); } catch { return false; }
};

/** Where a PostgreSQL server is installed on this machine, or null. */
function findPostgres() {
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  if (process.platform === "win32") {
    const root = path.join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL");
    const versions = exists(root) ? fs.readdirSync(root).filter((v) => exists(path.join(root, v, "bin", "postgres.exe"))) : [];
    return versions.length ? `PostgreSQL ${versions.sort((a, b) => b - a)[0]}` : null;
  }
  if (process.platform === "darwin") {
    if (exists("/Applications/Postgres.app")) return "Postgres.app";
    for (const prefix of ["/opt/homebrew/opt", "/usr/local/opt"]) {
      const kegs = exists(prefix) ? fs.readdirSync(prefix).filter((k) => /^postgresql(@\d+)?$/.test(k)) : [];
      if (kegs.length) return `Homebrew ${kegs.sort().at(-1)}`;
    }
  }
  return null;
}

/** Can the server in the connection string be reached and signed in to? Uses its "postgres" database. */
async function pingServer() {
  const url = new URL(settings.databaseUrl || DEFAULT_DB_URL);
  url.pathname = "/postgres";
  const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  try {
    await client.connect();
    return { reachable: true };
  } catch (e) {
    if (e.code === "28P01" || e.code === "28000") return { reachable: true, authError: e.message };
    return { reachable: false };
  } finally {
    client.end().catch(() => {});
  }
}

const canInstallHere = () => (process.platform === "win32" ? hasWinget() : process.platform === "darwin" && !!findBrew());

async function toolsStatus() {
  const [server, ollama] = await Promise.all([pingServer(), ollamaStatus()]);
  return {
    platform: process.platform,
    installed: findPostgres(),
    ...server,
    canInstall: canInstallHere(),
    needsBrew: process.platform === "darwin" && !findBrew(),
    provider: provider(settings.agentProvider),
    ollama,
    claudeCode: await claudeCodeStatus(),
    node: nodeStatus(),
  };
}

// ---------- Claude Code (the `claude` command) ----------

let agentModule;
/** Where the `claude` command is, found the same way the agent finds it, or null. */
async function claudeCodeStatus() {
  try {
    agentModule ??= await import(pathToFileURL(path.join(SCRIPTS_DIR, "bluebook-agent.mjs")).href);
    const found = agentModule.findClaudeCode();
    return { path: found ? found.pre[0] ?? found.cmd : null };
  } catch (e) {
    return { path: null, error: e.message };
  }
}

// ---------- optional tool (Node.js) ----------
// The app runs the Blue Book scripts with the Node.js built into Electron, so a separate Node.js
// is only needed to run them from a terminal, or to use it via "Node.js executable" in Settings.

/** A Node.js installed on this machine (not the one built into the app), or null. */
function findNode() {
  const exe = process.platform === "win32" ? "node.exe" : "node";
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  if (process.platform === "win32") dirs.push(path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs"));
  else dirs.push("/opt/homebrew/bin", "/usr/local/bin"); // apps opened from the Dock don't get the shell's PATH
  return dirs.map((d) => path.join(d, exe)).find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) ?? null;
}

function nodeStatus() {
  const found = findNode();
  let version = null;
  if (found) {
    try { version = execFileSync(found, ["--version"], { encoding: "utf8", timeout: 5000, windowsHide: true }).trim(); } catch { /* broken install */ }
  }
  return { builtIn: process.versions.node, path: found, version, canInstall: canInstallHere() };
}

function installNode() {
  if (findNode()) throw new Error("Node.js is already installed.");
  if (process.platform === "win32") {
    const args = ["install", "--id", "OpenJS.NodeJS.LTS", "--exact", "--source", "winget",
      "--accept-package-agreements", "--accept-source-agreements", "--silent"];
    return runProcess("install-node", "winget", args, {}, `winget ${args.join(" ")}\nWindows will ask for permission to install.`);
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    const env = { ...process.env, PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ""}` };
    return runProcess("install-node", brew, ["install", "node"], { env }, "brew install node");
  }
  throw new Error("Install Node.js from nodejs.org.");
}

// ---------- required tools (Ollama, for the Qwen research agent) ----------

const ollamaHost = () => (settings.ollamaHost || DEFAULT_OLLAMA_HOST).replace(/\/+$/, "");
const qwenModel = () => settings.qwenModel || DEFAULT_QWEN_MODEL;

/** The Ollama program on this machine, or null. */
function findOllama() {
  const candidates = process.platform === "win32"
    ? [path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe")]
    : ["/Applications/Ollama.app/Contents/Resources/ollama", "/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

async function ollamaStatus() {
  const model = qwenModel();
  let models = null;
  try {
    const r = await fetch(`${ollamaHost()}/api/tags`, { signal: AbortSignal.timeout(3000) });
    models = ((await r.json()).models ?? []).map((m) => m.name);
  } catch { /* not running */ }
  return {
    host: ollamaHost(),
    model,
    installed: !!findOllama(),
    reachable: models !== null,
    modelReady: !!models && (models.includes(model) || models.includes(`${model}:latest`)),
    hasSearchKey: !!(settings.ollamaApiKey || process.env.OLLAMA_API_KEY),
    freeSearch: settings.qwenSearch !== "ollama",
    canInstall: canInstallHere(),
  };
}

function installOllama() {
  if (findOllama()) throw new Error("Ollama is already installed.");
  if (process.platform === "win32") {
    const args = ["install", "--id", "Ollama.Ollama", "--exact", "--source", "winget",
      "--accept-package-agreements", "--accept-source-agreements", "--silent"];
    return runProcess("install-ollama", "winget", args, {}, `winget ${args.join(" ")}`);
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    const env = { ...process.env, PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ""}` };
    return runProcess("install-ollama", "/bin/sh", ["-c", `set -e\n"${brew}" install ollama\n"${brew}" services start ollama`], { env },
      "brew install ollama && brew services start ollama");
  }
  throw new Error("Install Ollama from ollama.com/download.");
}

/** Starts the Ollama server in the background, the way its own app or service would. */
function startOllama() {
  const exe = findOllama();
  if (!exe) throw new Error("Ollama is not installed.");
  if (process.platform === "darwin" && exe.includes("Ollama.app")) {
    execFile("open", ["-a", "Ollama"]);
  } else if (process.platform === "darwin") {
    execFile(findBrew() ?? "brew", ["services", "start", "ollama"]);
  } else {
    // Prefer the tray app, which keeps the server running and starts it at login.
    const tray = path.join(path.dirname(exe), "ollama app.exe");
    const child = fs.existsSync(tray)
      ? spawn(tray, [], { detached: true, stdio: "ignore" })
      : spawn(exe, ["serve"], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
  }
}

/** Downloads the Qwen model through Ollama's API, printing progress to the log. */
function pullModel() {
  const { cmd, env } = nodeCommand();
  const code = `
    const [host, model] = process.argv.slice(-2);
    const r = await fetch(host + "/api/pull", { method: "POST", body: JSON.stringify({ model }) });
    if (!r.ok) { console.error("Ollama: " + (await r.text())); process.exit(1); }
    let last = "", buf = "";
    const dec = new TextDecoder();
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split("\\n"); buf = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const m = JSON.parse(line);
        if (m.error) { console.error(m.error); process.exit(1); }
        const pct = m.total ? " " + Math.floor((m.completed ?? 0) / m.total * 10) * 10 + "%" : "";
        const text = m.status + pct;
        if (text !== last) { console.log(text); last = text; }
      }
    }`;
  return runProcess("download-model", cmd, ["--input-type=module", "-e", code, ollamaHost(), qwenModel()], { env },
    `ollama pull ${qwenModel()}  (several GB; this can take a while)`);
}

/** Installs PostgreSQL with winget (Windows) or Homebrew (Mac), output going to the log. */
function installPostgres({ password } = {}) {
  if (findPostgres()) throw new Error("PostgreSQL is already installed.");
  if (process.platform === "win32") {
    // Kept to characters that need no quoting inside winget's --override string.
    if (!/^[A-Za-z0-9._-]{8,64}$/.test(password ?? "")) {
      throw new Error("Choose a password of at least 8 characters, using only letters, digits, dot, dash and underscore.");
    }
    const args = ["install", "--id", `PostgreSQL.PostgreSQL.${PG_VERSION}`, "--exact", "--source", "winget",
      "--accept-package-agreements", "--accept-source-agreements", "--silent", "--override"];
    const override = `--mode unattended --unattendedmodeui minimal --serverport 5432 --superpassword ${password}`;
    // Point the app at the new server. Saved now so the password isn't lost if the window closes mid-install.
    saveSettings({ ...settings, databaseUrl: `postgres://postgres:${encodeURIComponent(password)}@localhost:5432/bluebook` });
    return runProcess("install-postgres", "winget", [...args, override], {},
      `winget ${args.join(" ")} "${override.replace(password, "********")}"\n` +
        "Windows will ask for permission to install. This takes a few minutes.");
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    // The app connects as "postgres"; Homebrew names its superuser after the Mac user, so add that role.
    const script = [
      "set -e",
      `B="${brew}"`,
      `"$B" install postgresql@${PG_VERSION}`,
      `"$B" services start postgresql@${PG_VERSION}`,
      `P="$("$B" --prefix postgresql@${PG_VERSION})/bin"`,
      'for i in $(seq 1 30); do "$P/pg_isready" -q && break; sleep 1; done',
      `"$P/psql" -d postgres -tAc "select 1 from pg_roles where rolname = 'postgres'" | grep -q 1 || "$P/createuser" -s postgres`,
      'echo "PostgreSQL is installed and running."',
    ].join("\n");
    const env = { ...process.env, PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ""}` };
    return runProcess("install-postgres", "/bin/sh", ["-c", script], { env },
      `brew install postgresql@${PG_VERSION} && brew services start postgresql@${PG_VERSION}`);
  }
  throw new Error("Install PostgreSQL with your system's package manager.");
}

/** Homebrew's installer asks for the Mac password, so it runs in Terminal where the user can type it. */
function installBrew() {
  if (process.platform !== "darwin") throw new Error("Homebrew is only used on macOS.");
  const cmd = '/bin/bash -c \\"$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\\"';
  execFile("osascript", ["-e", `tell application "Terminal" to do script "${cmd}"`, "-e", 'tell application "Terminal" to activate']);
}

// ---------- database ----------

let pool = null;
function db() {
  pool ??= new pg.Pool({ connectionString: settings.databaseUrl || DEFAULT_DB_URL, max: 3 });
  return pool;
}
function resetPool() {
  pool?.end().catch(() => {});
  pool = null;
}

function friendlyDbError(e) {
  if (e.code === "3D000" || e.code === "42P01") return new Error('The database or its tables do not exist yet. Run "Set up database" first.');
  if (e.code === "ECONNREFUSED") return new Error("Cannot reach PostgreSQL. Check that the server is running and the connection string in Settings.");
  return e;
}

async function hasColumn(name) {
  const r = await db().query(
    "SELECT 1 FROM information_schema.columns WHERE table_name = 'companies' AND column_name = $1", [name]);
  return r.rowCount > 0;
}

async function stats() {
  try {
    const agent = await hasColumn("agent_checked_at");
    const r = await db().query(`
      SELECT count(*)::int AS total,
             count(website)::int AS with_website,
             count(emails)::int AS with_emails,
             count(*) FILTER (WHERE details_checked_at IS NULL)::int AS details_pending,
             count(*) FILTER (WHERE website IS NOT NULL AND emails_checked_at IS NULL)::int AS emails_pending,
             count(*) FILTER (WHERE details_checked_at IS NOT NULL
                               AND (website IS NULL OR (emails IS NULL AND emails_checked_at IS NOT NULL))
                               ${agent ? "AND agent_checked_at IS NULL" : ""})::int AS agent_pending
      FROM companies`);
    return r.rows[0];
  } catch (e) {
    throw friendlyDbError(e);
  }
}

const FILTERS = {
  all: "",
  email: "AND c.emails IS NOT NULL",
  "no-email": "AND c.emails IS NULL",
  "no-website": "AND c.website IS NULL",
};

function companyQuery({ text = "", filter = "all" }, agent) {
  const where = `WHERE ($1 = '' OR c.company ILIKE $1 OR c.city_state_zip ILIKE $1 OR c.emails ILIKE $1 OR c.website ILIKE $1)
                 ${FILTERS[filter] ?? ""}`;
  const sql = `
    SELECT c.proview_id, c.company, c.city_state_zip, c.phone, c.website, c.emails, c.profile_url,
           ${agent ? "c.agent_confidence" : "NULL AS agent_confidence"},
           (SELECT string_agg(t.trade_name, ', ' ORDER BY t.trade_name) FROM company_trades t
             WHERE t.proview_id = c.proview_id) AS trades
    FROM companies c ${where}
    ORDER BY c.company`;
  return { sql, params: [text.trim() ? `%${text.trim()}%` : ""] };
}

async function companies(q) {
  try {
    const { sql, params } = companyQuery(q, await hasColumn("agent_confidence"));
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 200));
    const offset = Math.max(0, Number(q.offset) || 0);
    const [rows, count] = await Promise.all([
      db().query(`${sql} LIMIT ${limit} OFFSET ${offset}`, params),
      db().query(`SELECT count(*)::int AS n FROM (${sql}) x`, params),
    ]);
    return { rows: rows.rows, total: count.rows[0].n };
  } catch (e) {
    throw friendlyDbError(e);
  }
}

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function exportCsv(win, q) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `bluebook-companies-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  try {
    const { sql, params } = companyQuery(q, await hasColumn("agent_confidence"));
    const { rows } = await db().query(sql, params);
    const cols = ["company", "city_state_zip", "phone", "website", "emails", "trades", "agent_confidence", "profile_url", "proview_id"];
    const lines = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))];
    fs.writeFileSync(filePath, "﻿" + lines.join("\r\n")); // BOM so Excel reads UTF-8
    return { filePath, count: rows.length };
  } catch (e) {
    throw friendlyDbError(e);
  }
}

// ---------- window and IPC ----------

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Meritage Desktop",
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  // Links open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
}

// Errors thrown in handlers reach the renderer as rejected promises with the message.
const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => fn(event, ...args));

app.whenReady().then(() => {
  settings = loadSettings();

  handle("settings:get", () => ({
    ...settings, apiKey: "", ollamaApiKey: "",
    hasApiKey: !!settings.apiKey, envApiKey: !!process.env.ANTHROPIC_API_KEY,
    hasOllamaApiKey: !!settings.ollamaApiKey, envOllamaApiKey: !!process.env.OLLAMA_API_KEY,
  }));
  handle("settings:set", (_e, s) => {
    const next = { ...settings, databaseUrl: s.databaseUrl, nodePath: s.nodePath,
      agentProvider: provider(s.agentProvider), qwenSearch: s.qwenSearch === "free" ? "free" : "ollama",
      claudeCodeModel: ["sonnet", "opus", "haiku"].includes(s.claudeCodeModel) ? s.claudeCodeModel : "",
      ollamaHost: s.ollamaHost || DEFAULT_OLLAMA_HOST, qwenModel: s.qwenModel || DEFAULT_QWEN_MODEL };
    if (s.clearApiKey) next.apiKey = "";
    else if (s.apiKey) next.apiKey = s.apiKey;
    if (s.clearOllamaApiKey) next.ollamaApiKey = "";
    else if (s.ollamaApiKey) next.ollamaApiKey = s.ollamaApiKey;
    saveSettings(next);
    return true;
  });
  handle("meta:get", () => loadMeta());
  handle("job:start", (_e, job, options) => startJob(job, options));
  handle("job:stop", () => stopJob());
  handle("job:running", () => running?.job ?? null);
  handle("db:stats", () => stats());
  handle("tools:status", () => toolsStatus());
  handle("tools:installPostgres", (_e, o) => installPostgres(o));
  handle("tools:installBrew", () => installBrew());
  handle("tools:installOllama", () => installOllama());
  handle("tools:startOllama", () => startOllama());
  handle("tools:pullModel", () => pullModel());
  handle("tools:installNode", () => installNode());
  handle("db:companies", (_e, q) => companies(q));
  handle("db:exportCsv", (e, q) => exportCsv(BrowserWindow.fromWebContents(e.sender), q));
  handle("shell:open", (_e, url) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on("window-all-closed", () => {
  stopJob();
  resetPool();
  if (process.platform !== "darwin") app.quit();
});
