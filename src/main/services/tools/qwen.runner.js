// Asking Qwen (a local model through Ollama) one question with web search and a JSON answer, using
// the Blue Book agent's Qwen loop with the Qwen settings from Settings. Used by the Contacts
// research agent when Settings' research agent is Qwen.
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { SCRIPTS_DIR, DEFAULT_OLLAMA_HOST, DEFAULT_QWEN_MODEL } = require("../../config");
const settings = require("../settings.service");

let agentModule;
const agent = async () =>
  (agentModule ??= await import(pathToFileURL(path.join(SCRIPTS_DIR, "bluebook-agent.mjs")).href));

/** Qwen's config from Settings (the OLLAMA_API_KEY environment variable also counts as the key). */
function qwenConfig() {
  const s = settings.get();
  return {
    host: (s.ollamaHost || DEFAULT_OLLAMA_HOST).replace(/\/+$/, ""),
    model: s.qwenModel || DEFAULT_QWEN_MODEL,
    search: s.qwenSearch === "free" ? "free" : "ollama",
    apiKey: s.ollamaApiKey || process.env.OLLAMA_API_KEY || "",
  };
}

/** Throws when Qwen can't run: Ollama down, the model not downloaded, or no search key. */
async function checkQwen() {
  const cfg = qwenConfig();
  await (await agent()).checkQwen(cfg);
  return cfg;
}

/**
 * One question for Qwen. Resolves like runClaude: { ok: true, value } or
 * { ok: false, fatal, error }; never rejects. `stop` is an AbortSignal.
 */
async function runQwen(cfg, { system, prompt, schema, stop }) {
  try {
    const value = await (await agent()).askQwen(cfg, { system, prompt, schema, stop });
    if (!value || typeof value !== "object") return { ok: false, fatal: false, error: "Qwen's answer was not in the expected format." };
    return { ok: true, value };
  } catch (e) {
    return { ok: false, fatal: !!e?.fatal, error: e?.message ?? String(e) };
  }
}

module.exports = { qwenConfig, checkQwen, runQwen };
