// Claude Code (the `claude` command), for the "Claude through Claude Code" research agent.
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { SCRIPTS_DIR } = require("../../config");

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

module.exports = { claudeCodeStatus };
