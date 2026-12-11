// The Required tools check: everything Settings shows in one call.
const { provider } = require("../../lib/settings");
const settings = require("../settings.service");
const { findBrew, canInstallHere } = require("./system.service");
const { findPostgres, pingServer } = require("./postgres.service");
const { ollamaStatus } = require("./ollama.service");
const { nodeStatus } = require("./node.service");
const { claudeCodeStatus } = require("./claude-code.service");

async function toolsStatus() {
  const [server, ollama, claudeCode] = await Promise.all([pingServer(), ollamaStatus(), claudeCodeStatus()]);
  return {
    platform: process.platform,
    installed: findPostgres(),
    ...server,
    canInstall: canInstallHere(),
    needsBrew: process.platform === "darwin" && !findBrew(),
    provider: provider(settings.get().agentProvider),
    ollama,
    claudeCode,
    node: nodeStatus(),
  };
}

module.exports = { toolsStatus };
