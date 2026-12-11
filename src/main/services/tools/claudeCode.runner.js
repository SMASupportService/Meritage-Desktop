// Running the `claude` command (Claude Code, on the user's Claude plan) for one question with a
// JSON answer. Shared by the Contacts research agent and the Email page.
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { SCRIPTS_DIR } = require("../../config");
const settings = require("../settings.service");
const { parseClaudeReply } = require("../../lib/contactResearch");

let agentModule;
/** The `claude` command, found the same way the Blue Book agent finds it. Throws if missing. */
async function claudeCommand() {
  agentModule ??= await import(pathToFileURL(path.join(SCRIPTS_DIR, "bluebook-agent.mjs")).href);
  const found = agentModule.findClaudeCode();
  if (!found) throw new Error("Claude Code is not installed (the `claude` command was not found). Install it from claude.com/claude-code, or set CLAUDE_PATH.");
  return found;
}

/** The command, arguments and environment to run `claude` with `args`. */
function command(claude, args, extraEnv = {}) {
  // Without an API key in its environment, Claude Code uses the plan the user signed in with.
  const env = { ...process.env, ...extraEnv };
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
  return { cmd, args: [...claude.pre, ...args], env };
}

/**
 * Run `claude -p` with `args` (after -p), the prompt on stdin, and read its JSON reply.
 * onChild(child) lets the caller stop it. Resolves parseClaudeReply's result; never rejects.
 */
function runClaude(claude, { args, prompt, env: extraEnv, timeoutMs = 5 * 60_000, onChild = () => {}, isStopping = () => false }) {
  const { cmd, args: all, env } = command(claude, ["-p", "--output-format", "json", ...args], extraEnv);
  return new Promise((resolve) => {
    const child = spawn(cmd, all, { cwd: os.tmpdir(), env, windowsHide: true });
    onChild(child);
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, fatal: true, error: `Could not start Claude Code: ${e.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (isStopping()) return resolve({ ok: false, fatal: false, error: "Stopped." });
      if (timedOut) return resolve({ ok: false, fatal: false, error: `Claude Code took longer than ${Math.round(timeoutMs / 60_000)} minutes.` });
      resolve(parseClaudeReply(out, err, code));
    });
    child.stdin.end(prompt);
  });
}

/** Run `claude` with plain arguments (no -p) and return its output, e.g. `mcp list`. */
function runClaudeText(claude, args, { env: extraEnv, timeoutMs = 120_000 } = {}) {
  const { cmd, args: all, env } = command(claude, args, extraEnv);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, all, { cwd: os.tmpdir(), env, windowsHide: true });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => { clearTimeout(timer); reject(new Error(`Could not start Claude Code: ${e.message}`)); });
    child.on("close", () => { clearTimeout(timer); resolve(out); });
    child.stdin.end();
  });
}

module.exports = { claudeCommand, runClaude, runClaudeText };
