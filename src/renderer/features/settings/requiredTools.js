// Settings → Required tools: the status rows, their install buttons, and the Run jobs warning.
import { api, errorText } from "../../api.js";
import { $, show } from "../../shared/dom.js";
import { postgresView, ollamaView, nodeView, claudeCodeText, missingTools } from "../../shared/lib/toolStatus.js";
import { output, mirrorToToolLog } from "../run-jobs/log.js";
import { setRunning } from "../run-jobs/jobs.js";

/** Jobs that install or download a tool; their output also shows under Required tools. */
export const TOOL_JOBS = new Set(["install-postgres", "install-ollama", "download-model", "install-node"]);

/** Paints one row: prefix is "pg", "ollama" or "node"; buttons maps element ids to visible or not. */
function paint(prefix, { dot, text, buttons }) {
  $(`#${prefix}Dot`).className = `tool-dot ${dot}`;
  $(`#${prefix}Status`).textContent = text;
  for (const [id, on] of Object.entries(buttons)) show(`#${id}`, on);
}

export async function checkTools() {
  let t;
  try {
    t = await api.toolsStatus();
  } catch (e) {
    return paint("pg", { dot: "bad", text: `Could not check: ${errorText(e)}`, buttons: {} });
  }
  show("#brewRow", t.needsBrew);
  paint("pg", postgresView(t));
  paint("ollama", ollamaView(t.ollama, t.provider === "qwen", t.needsBrew));
  paint("node", nodeView(t.node, t.needsBrew));
  $("#claudeCodeState").title = t.claudeCode.path ?? "";
  $("#claudeCodeState").textContent = claudeCodeText(t.claudeCode);

  const missing = missingTools(t);
  show("#toolsBanner", missing.length > 0);
  $("#toolsBannerText").textContent = `Not ready yet: ${missing.join(" and ")}. Install or fix it under Required tools in Settings.`;
}

/** Starts a tool install or download; its output streams like a job's. */
async function runTool(fn, job, arg) {
  mirrorToToolLog(true);
  try {
    await fn(arg);
    setRunning(job);
    return true;
  } catch (e) {
    output(`${errorText(e)}\n`, "stderr");
    mirrorToToolLog(false);
    return false;
  }
}

/** After installing Ollama: start it, wait for it to answer, then download the Qwen model. */
export async function startOllamaThenPull() {
  await api.startOllama().catch(() => {});
  output("Starting Ollama…\n", "info");
  for (let i = 0; i < 30; i++) {
    const { ollama } = await api.toolsStatus();
    if (ollama.reachable) {
      if (ollama.modelReady) break;
      return void runTool(api.pullModel, "download-model");
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  mirrorToToolLog(false);
  checkTools();
}

export function initRequiredTools({ onRecheck }) {
  $("#recheckTools").addEventListener("click", () => { checkTools(); onRecheck(); });
  $("#openToolsSettings").addEventListener("click", () => $(".nav[data-view=settings]").click());
  $("#installBrew").addEventListener("click", () => api.installBrew());
  $("#installPg").addEventListener("click", async () => {
    if (await runTool(api.installPostgres, "install-postgres", { password: $("#pgPassword").value })) $("#pgPassword").value = "";
  });
  $("#installOllama").addEventListener("click", () => runTool(api.installOllama, "install-ollama"));
  $("#pullModel").addEventListener("click", () => runTool(api.pullModel, "download-model"));
  $("#installNode").addEventListener("click", () => runTool(api.installNode, "install-node"));
  $("#startOllama").addEventListener("click", async () => {
    await api.startOllama().catch((e) => output(`${errorText(e)}\n`, "stderr"));
    setTimeout(checkTools, 3000);
  });
  $("#getOllamaKey").addEventListener("click", () => api.openExternal("https://ollama.com/settings/keys"));
}
