// Starting and stopping jobs, and the "Running: …" status in the sidebar.
import { api, errorText } from "../../api.js";
import { $, $$ } from "../../shared/dom.js";
import { output } from "./log.js";

/** Buttons that start a process; only one process runs at a time. */
const START_BUTTONS = "form.card[data-job] button[type=submit],#setupDb, #installPg, #installOllama, #pullModel, #installNode";

export function setRunning(job) {
  $("#jobStatus").textContent = job ? `Running: ${job}` : "Idle";
  $("#jobStatus").classList.toggle("busy", !!job);
  $("#stopJob").disabled = !job;
  $$(START_BUTTONS).forEach((b) => (b.disabled = !!job));
}

export async function startJob(job, options = {}) {
  try {
    await api.startJob(job, options);
    setRunning(job);
  } catch (e) {
    output(`${errorText(e)}\n`, "stderr");
  }
}
