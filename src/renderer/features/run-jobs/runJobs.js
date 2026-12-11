// The Run jobs page: database counts, the four job cards, suggestions for their fields, the log.
import { api } from "../../api.js";
import { $, $$, el, showError } from "../../shared/dom.js";
import { costQuestion } from "../../shared/lib/provider.js";
import { state } from "../../shared/state.js";
import { output, clearLog } from "./log.js";
import { startJob } from "./jobs.js";

export async function loadStats() {
  const box = $("#stats");
  try {
    const s = await api.stats();
    const tile = (label, value, hint) =>
      el("div", { className: "stat" }, el("div", { className: "stat-value", textContent: value.toLocaleString() }),
        el("div", { className: "stat-label", textContent: label }), hint && el("div", { className: "stat-hint", textContent: hint }));
    box.replaceChildren(
      tile("Companies", s.total),
      tile("With website", s.with_website),
      tile("With email", s.with_emails),
      tile("Need details", s.details_pending, "step 2"),
      tile("Need email check", s.emails_pending, "step 3"),
      tile("For agent", s.agent_pending, "step 4"),
    );
    showError($("#runError"), null);
  } catch (e) {
    box.replaceChildren();
    showError($("#runError"), e);
  }
}

/** Trade and location suggestions for the Search card, read from the Blue Book search script. */
export async function loadMeta() {
  try {
    const m = await api.getMeta();
    const opt = (value, label) => el("option", { value, label: label ?? "" });
    $("#tradeList").replaceChildren(
      opt("all", "Every trade"),
      ...m.tradeGroups.map((g) => opt(g, "Trade group")),
      ...Object.entries(m.trades).map(([code, name]) => opt(code, name)),
    );
    $("#locationList").replaceChildren(
      opt("all", "Every region"),
      opt("usa", "Whole country"),
      ...Object.values(m.states).filter((s) => s.regions.length).map((s) => opt(s.name.toLowerCase(), "State")),
      ...m.areas.map((a) => opt(a, "US area")),
      ...["socal", "norcal", "nyc", "dc metro", "bay area"].map((a) => opt(a, "Metro")),
      ...Object.entries(m.regions).map(([code, name]) => opt(code, name)),
    );
  } catch (e) {
    output(`Could not load trade and location lists: ${e.message}\n`, "stderr");
  }
}

export function initRunJobs() {
  $$("form.card[data-job]").forEach((form) =>
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const options = {};
      for (const input of form.querySelectorAll("input[name]")) {
        options[input.name] = input.type === "checkbox" ? input.checked : input.value;
      }
      const question = form.dataset.job === "agent" ? costQuestion(state.provider, options.limit) : null;
      if (question && !confirm(question)) return;
      startJob(form.dataset.job, options);
    }),
  );
  $("#refreshStats").addEventListener("click", loadStats);
  $("#setupDb").addEventListener("click", () => startJob("setup"));
  $("#stopJob").addEventListener("click", () => api.stopJob());
  $("#clearLog").addEventListener("click", clearLog);
}
