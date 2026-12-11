// Ollama and the Qwen model, for the Qwen research agent.
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_OLLAMA_HOST, DEFAULT_QWEN_MODEL } = require("../../config");
const { hasModel } = require("../../lib/tools");
const settings = require("../settings.service");
const { nodeCommand, runProcess } = require("../jobs.service");
const { findBrew, brewEnv, canInstallHere, wingetInstall } = require("./system.service");

const ollamaHost = () => (settings.get().ollamaHost || DEFAULT_OLLAMA_HOST).replace(/\/+$/, "");
const qwenModel = () => settings.get().qwenModel || DEFAULT_QWEN_MODEL;

/** The Ollama program on this machine, or null. */
function findOllama() {
  const candidates = process.platform === "win32"
    ? [path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe")]
    : ["/Applications/Ollama.app/Contents/Resources/ollama", "/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

async function ollamaStatus() {
  const s = settings.get();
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
    modelReady: hasModel(models, model),
    hasSearchKey: !!(s.ollamaApiKey || process.env.OLLAMA_API_KEY),
    freeSearch: s.qwenSearch !== "ollama",
    canInstall: canInstallHere(),
  };
}

function installOllama() {
  if (findOllama()) throw new Error("Ollama is already installed.");
  if (process.platform === "win32") {
    const args = wingetInstall("Ollama.Ollama");
    return runProcess("install-ollama", "winget", args, {}, `winget ${args.join(" ")}`);
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    return runProcess("install-ollama", "/bin/sh", ["-c", `set -e\n"${brew}" install ollama\n"${brew}" services start ollama`],
      { env: brewEnv(brew) }, "brew install ollama && brew services start ollama");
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

module.exports = { ollamaStatus, installOllama, startOllama, pullModel };
