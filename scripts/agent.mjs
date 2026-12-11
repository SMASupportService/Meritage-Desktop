#!/usr/bin/env node
// Runs the research agent from a terminal with the settings saved in the app (database connection,
// Qwen model and address, search choice, Claude model). Environment variables win over them.
// Saved keys are encrypted by the app and can't be read here: set ANTHROPIC_API_KEY or
// OLLAMA_API_KEY in your environment if the chosen setup needs one.
//
//   npm run agent:claude -- --limit 5    Claude through Claude Code (your Claude plan)
//   npm run agent:qwen -- --limit 5      Qwen on this computer, free search
//   npm run agent -- --provider claude   any agent option, e.g. the paid Claude API
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// .env (see .env.example) first; variables already set in the shell win.
if (fs.existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));
const agent = path.join(root, "out", "bluebook", "bluebook-agent.mjs");

/** The app's settings.json (installed app or `npm start`), newest first; {} if none. */
function appSettings() {
  const base = process.platform === "win32" ? process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming")
    : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support")
    : process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
  const files = ["Meritage Desktop", "meritage-desktop"]
    .map((d) => path.join(base, d, "settings.json"))
    .filter((f) => fs.existsSync(f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const f of files) {
    try {
      return { file: f, ...JSON.parse(fs.readFileSync(f, "utf8")) };
    } catch { /* unreadable: try the next */ }
  }
  return {};
}

const s = appSettings();
const env = { ...process.env };
const fill = (name, value) => { if (!env[name] && value) env[name] = value; };
fill("DATABASE_URL", s.databaseUrl);
fill("OLLAMA_HOST", s.ollamaHost);
fill("QWEN_MODEL", s.qwenModel);
fill("QWEN_SEARCH", s.qwenSearch);
fill("CLAUDE_CODE_MODEL", s.claudeCodeModel);
if (s.file) console.error(`Using settings from ${s.file}`);

if (!fs.existsSync(agent)) {
  console.error('The agent is not built. Run "npm run build:bluebook" first.');
  process.exit(1);
}
const child = spawn(process.execPath, [agent, ...process.argv.slice(2)], { env, stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(signal ? 1 : code ?? 1));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
