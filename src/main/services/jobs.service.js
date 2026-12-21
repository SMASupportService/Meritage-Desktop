// Runs one process at a time (a Blue Book job or a tool install) and streams its output to the
// window as "job:output" / "job:exit" events.
const { BrowserWindow } = require("electron");
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { SCRIPTS_DIR } = require("../config");
const { buildJob } = require("../lib/jobs");
const { resultCollector } = require("../lib/bluebookResult");
const { scriptEnv } = require("../lib/settings");
const settings = require("./settings.service");

let running = null; // { child, job, done }

function send(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload);
}

/** The node binary and environment used to run the compiled Blue Book scripts. */
function nodeCommand() {
  const s = settings.get();
  const env = scriptEnv(s, process.env);
  if (s.nodePath) return { cmd: s.nodePath, env };
  return { cmd: process.execPath, env: { ...env, ELECTRON_RUN_AS_NODE: "1" } };
}

function checkScripts() {
  const missing = ["bluebook-search.mjs", "bluebook-agent.mjs"].filter((f) => !fs.existsSync(path.join(SCRIPTS_DIR, f)));
  if (missing.length) {
    throw new Error(`Blue Book scripts not built (missing ${missing.join(", ")}). Run "npm run build:bluebook".`);
  }
}

/**
 * Runs a process, streaming its output to the log. `shown` is what the log says it runs. The
 * promise resolves with { code, signal, error?, result? }: result is the last BLUEBOOK_RESULT line
 * the process printed on stdout (lib/bluebookResult.js), when there was one.
 */
function runProcess(job, cmd, args, opts, shown) {
  if (running) throw new Error(`"${running.job}" is still running. Stop it first.`);
  const child = spawn(cmd, args, { ...opts, windowsHide: true });
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  running = { child, job, done };
  const collector = resultCollector();
  send("job:started", { job });
  send("job:output", { stream: "info", text: `> ${shown}\n` });
  child.stdout.setEncoding("utf8").on("data", (text) => {
    collector.push(text);
    send("job:output", { stream: "stdout", text });
  });
  child.stderr.setEncoding("utf8").on("data", (text) => send("job:output", { stream: "stderr", text }));
  let ended = false;
  const end = (code, signal, error) => {
    if (ended) return; // "error" and "close" can both fire for a process that never started
    ended = true;
    running = null;
    send("job:exit", { job, code, signal });
    const result = collector.end();
    finish({ code, signal, ...(error ? { error } : {}), ...(result ? { result } : {}) });
  };
  child.on("error", (e) => {
    send("job:output", { stream: "stderr", text: `Could not start: ${e.message}\n` });
    if (child.pid == null) end(null, null, e.message);
  });
  child.on("close", (code, signal) => end(code, signal));
  return { job };
}

/** Starts a Blue Book job (setup, search, details, emails, agent). */
function startJob(job, options) {
  checkScripts();
  const script = buildJob(job, options);
  const { cmd, env } = nodeCommand();
  return runProcess(job, cmd, script, { cwd: SCRIPTS_DIR, env }, `${job}: ${script.join(" ")}`);
}

/** Starts a Blue Book job and resolves when it ends: { code, signal, error?, result? }. */
async function runJob(job, options) {
  startJob(job, options);
  return running.done;
}

function stopJob() {
  if (!running) return;
  const { pid } = running.child;
  // On Windows kill the whole tree; pg may leave the process waiting otherwise.
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {});
  else running.child.kill("SIGTERM");
}

const runningJob = () => running?.job ?? null;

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

module.exports = { nodeCommand, runProcess, startJob, runJob, stopJob, runningJob, loadMeta };
