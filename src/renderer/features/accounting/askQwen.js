// The Ask Qwen panel on Accounting: a summary or an answer about the figures on the page, written
// by the local Qwen model as it goes. Read-only: it can't change anything.
import { api } from "../../api.js";
import { $, show, showError } from "../../shared/dom.js";

let busy = false;
let turn = 0; // answers still arriving for an older turn (after signing out) are dropped

function setBusy(on) {
  busy = on;
  document.querySelectorAll("#askQwen .ask-button").forEach((b) => { b.disabled = on; });
  show("#askStop", on);
}

export async function loadAskQwen() {
  const i = await api.accountingAiInfo();
  $("#askWhere").textContent = i.local
    ? `${i.model} on this computer. Your figures stay here, and it doesn't search the web.`
    : `${i.model} through ${i.host}: your figures are sent off this computer to answer.`;
}

async function ask(question, label) {
  if (busy) return;
  const mine = ++turn;
  setBusy(true);
  showError($("#askError"), null);
  $("#askQuestionShown").textContent = label;
  $("#askAnswer").textContent = "";
  $("#askState").textContent = "Reading the figures… The first answer can take a minute or more while the model loads.";
  show("#askResult", true);
  try {
    const r = await api.accountingAsk({ question, year: Number($("#pictureYear").value) || undefined, period: $("#acctPeriod").value });
    if (mine !== turn) return;
    $("#askAnswer").textContent = r.text.trim();
    $("#askState").textContent = r.stopped ? "Stopped."
      : `${r.cut ? "The answer was cut short. " : ""}Written by ${r.model}. It can make mistakes: check amounts against the tables.`;
  } catch (e) {
    if (mine !== turn) return;
    show("#askResult", false);
    showError($("#askError"), e);
  } finally {
    if (mine === turn) setBusy(false);
  }
}

export function resetAskQwen() {
  turn++;
  api.accountingAskStop();
  setBusy(false);
  show("#askResult", false);
  showError($("#askError"), null);
  $("#askAnswer").textContent = $("#askQuestionShown").textContent = $("#askInput").value = "";
}

export function initAskQwen() {
  api.onAccountingAiText((t) => {
    if (!busy) return;
    $("#askState").textContent = "Writing…";
    $("#askAnswer").textContent += t;
  });
  $("#askSummary").addEventListener("click", () => ask("", "Summary"));
  document.querySelectorAll("#askQwen [data-ask]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.ask, b.dataset.ask)));
  $("#askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#askInput").value.trim();
    if (q) ask(q, q);
  });
  $("#askStop").addEventListener("click", () => api.accountingAskStop());
}
