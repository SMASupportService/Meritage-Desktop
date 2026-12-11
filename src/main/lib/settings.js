// Pure rules for the app's settings: defaults, what the renderer may change, what it may see, and
// the environment the Blue Book scripts get. No Electron or file access here, so it can be tested.
const { DEFAULT_DB_URL, DEFAULT_OLLAMA_HOST, DEFAULT_QWEN_MODEL } = require("../config");

/** Research agent: "claude" (Anthropic API, per-use cost), "claude-code" (the `claude` command on
 * the user's Claude plan) or "qwen" (local Ollama). */
const PROVIDERS = ["claude", "claude-code", "qwen"];
const CLAUDE_CODE_MODELS = ["sonnet", "opus", "haiku"];
/** Saved encrypted (OS keychain) as <name>Enc; never sent to the renderer. */
const SECRETS = ["apiKey", "ollamaApiKey"];
/** Saved in plain text. */
const PLAIN = ["databaseUrl", "nodePath", "agentProvider", "ollamaHost", "qwenModel", "qwenSearch", "claudeCodeModel", "autorun"];

const provider = (p) => (PROVIDERS.includes(p) ? p : "claude-code");

function defaultSettings() {
  return {
    databaseUrl: DEFAULT_DB_URL,
    nodePath: "", // empty = use the Node.js built into Electron
    apiKey: "",
    agentProvider: "claude-code",
    claudeCodeModel: "", // empty = the plan's default model
    qwenSearch: "ollama", // "ollama" (Ollama's search API, free key) or "free" (DuckDuckGo / Brave pages, small batches)
    ollamaHost: DEFAULT_OLLAMA_HOST,
    qwenModel: DEFAULT_QWEN_MODEL,
    ollamaApiKey: "", // for Ollama's web search API
    autorun: null, // the automatic run (lib/autorun.js cleanAutorun fills the defaults)
  };
}

/** The next settings after the user saves the Settings form. Unknown values fall back to defaults;
 * a key left empty keeps the saved one unless its "remove" box is ticked. */
function applyInput(current, input) {
  const next = {
    ...current,
    databaseUrl: input.databaseUrl,
    nodePath: input.nodePath,
    agentProvider: provider(input.agentProvider),
    qwenSearch: input.qwenSearch === "free" ? "free" : "ollama",
    claudeCodeModel: CLAUDE_CODE_MODELS.includes(input.claudeCodeModel) ? input.claudeCodeModel : "",
    ollamaHost: input.ollamaHost || DEFAULT_OLLAMA_HOST,
    qwenModel: input.qwenModel || DEFAULT_QWEN_MODEL,
  };
  if (input.clearApiKey) next.apiKey = "";
  else if (input.apiKey) next.apiKey = input.apiKey;
  if (input.clearOllamaApiKey) next.ollamaApiKey = "";
  else if (input.ollamaApiKey) next.ollamaApiKey = input.ollamaApiKey;
  return next;
}

/** What the renderer sees: keys blanked, with flags saying whether one is saved or in the environment. */
function publicView(s, env) {
  return {
    ...s, apiKey: "", ollamaApiKey: "",
    hasApiKey: !!s.apiKey, envApiKey: !!env.ANTHROPIC_API_KEY,
    hasOllamaApiKey: !!s.ollamaApiKey, envOllamaApiKey: !!env.OLLAMA_API_KEY,
  };
}

/** The environment the Blue Book scripts run with. */
function scriptEnv(s, baseEnv) {
  const env = { ...baseEnv, DATABASE_URL: s.databaseUrl || DEFAULT_DB_URL, FORCE_COLOR: "0" };
  if (s.apiKey) env.ANTHROPIC_API_KEY = s.apiKey;
  if (s.ollamaApiKey) env.OLLAMA_API_KEY = s.ollamaApiKey;
  env.AGENT_PROVIDER = provider(s.agentProvider);
  env.QWEN_SEARCH = s.qwenSearch === "free" ? "free" : "ollama";
  if (s.claudeCodeModel) env.CLAUDE_CODE_MODEL = s.claudeCodeModel;
  env.OLLAMA_HOST = s.ollamaHost || DEFAULT_OLLAMA_HOST;
  env.QWEN_MODEL = s.qwenModel || DEFAULT_QWEN_MODEL;
  return env;
}

module.exports = { PROVIDERS, SECRETS, PLAIN, provider, defaultSettings, applyInput, publicView, scriptEnv };
