// Settings → Connection and research agent: the form and its saved values.
import { api, errorText } from "../../api.js";
import { $, el, show } from "../../shared/dom.js";
import { agentDescription } from "../../shared/lib/provider.js";
import { state } from "../../shared/state.js";

const form = $("#settingsForm");

/** Shows the settings and agent-card wording for the chosen research agent. */
function showProvider(p) {
  state.provider = p;
  show("#claudeSettings", p === "claude");
  show("#claudeCodeSettings", p === "claude-code");
  show("#qwenSettings", p === "qwen");
  const d = agentDescription(p);
  $("#agentDesc").replaceChildren(d.text, el(d.warn ? "strong" : "span", { textContent: d.note }));
}

const showSearch = () => show("#ollamaKeyFields", form.qwenSearch.value === "ollama");

const keyState = (saved, inEnv, envName, none) => saved
  ? "A key is saved (encrypted). Enter a new one to replace it."
  : inEnv ? `No key saved; ${envName} from your environment will be used.` : none;

export async function loadSettings() {
  const s = await api.getSettings();
  form.databaseUrl.value = s.databaseUrl;
  form.nodePath.value = s.nodePath;
  form.agentProvider.value = s.agentProvider;
  form.claudeCodeModel.value = s.claudeCodeModel;
  form.qwenModel.value = s.qwenModel;
  form.qwenSearch.value = s.qwenSearch;
  form.ollamaHost.value = s.ollamaHost;
  form.apiKey.value = "";
  form.clearApiKey.checked = false;
  form.ollamaApiKey.value = "";
  form.clearOllamaApiKey.checked = false;
  $("#apiKeyState").textContent = keyState(s.hasApiKey, s.envApiKey, "ANTHROPIC_API_KEY", "No key saved.");
  $("#ollamaKeyState").textContent = keyState(s.hasOllamaApiKey, s.envOllamaApiKey, "OLLAMA_API_KEY",
    "Needed for web search. Create one free at ollama.com/settings/keys.");
  showSearch();
  showProvider(s.agentProvider);
}

/** onSaved runs after a successful save (to refresh what depends on the settings). */
export function initSettingsForm({ onSaved }) {
  form.agentProvider.addEventListener("change", () => showProvider(form.agentProvider.value));
  form.qwenSearch.addEventListener("change", showSearch);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.setSettings({
        databaseUrl: form.databaseUrl.value.trim(),
        nodePath: form.nodePath.value.trim(),
        apiKey: form.apiKey.value.trim(),
        clearApiKey: form.clearApiKey.checked,
        agentProvider: form.agentProvider.value,
        claudeCodeModel: form.claudeCodeModel.value,
        qwenModel: form.qwenModel.value.trim(),
        qwenSearch: form.qwenSearch.value,
        ollamaHost: form.ollamaHost.value.trim(),
        ollamaApiKey: form.ollamaApiKey.value.trim(),
        clearOllamaApiKey: form.clearOllamaApiKey.checked,
      });
      await loadSettings();
      $("#savedMsg").classList.remove("hidden");
      setTimeout(() => $("#savedMsg").classList.add("hidden"), 2000);
      onSaved();
    } catch (err) {
      alert(errorText(err)); // the form keeps what was typed
    }
  });
}
