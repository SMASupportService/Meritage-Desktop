// The Settings page's "Automatic start" card: open the app at login and run the Blue Book jobs, the
// CRM contacts research agent and the PE outreach scan, one after another; "Run now" tries it.
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";

const STATUS = { queued: "Waiting", running: "Running", done: "Done", skipped: "Skipped", failed: "Failed", stopped: "Stopped" };
const BOOLS = ["startAtLogin", "blueBook", "contacts", "email"];
const FIELDS = ["searchLocation", "searchTrades", "searchMaxPages", "jobLimit", "contactsLimit", "emailLimit"];

function fill(s) {
  const f = $("#autorunForm");
  for (const k of BOOLS) f[k].checked = !!s[k];
  for (const k of FIELDS) f[k].value = s[k] ?? "";
  syncFields();
}

/** Each service's fields are only usable when it is ticked. */
function syncFields() {
  const f = $("#autorunForm");
  for (const k of ["blueBook", "contacts", "email"]) {
    const box = f[k].closest("label").nextElementSibling;
    box.querySelectorAll("input").forEach((i) => (i.disabled = !f[k].checked));
  }
}

function renderState(st) {
  const running = !!st?.running;
  show("#autorunRun", !running);
  show("#autorunStop", running);
  $("#autorunStop").disabled = !!st?.stopping;
  const list = $("#autorunSteps");
  list.replaceChildren(...(st?.steps ?? []).map((s) =>
    el("li", {}, el("span", { className: `st ${s.status}`, textContent: STATUS[s.status] ?? s.status }), ` ${s.label}`, s.note ? ` · ${s.note}` : "")));
  show("#autorunSteps", !!st?.steps?.length);
  showError($("#autorunError"), st?.error ?? null);
}

export async function loadAutorun() {
  try {
    const { settings, state, supported, packaged } = await api.autorunGet();
    fill(settings);
    renderState(state);
    const f = $("#autorunForm");
    f.startAtLogin.disabled = !supported;
    $("#autorunNote").textContent = !supported
      ? "Starting at login is only set up for Windows and macOS. Run now still works."
      : `They run one after another, so your Claude plan isn't used by three things at once. You stay signed in to the CRM; if the sign-in has expired, nothing runs.${packaged ? "" : " (Development copy: the login item opens this folder with Electron.)"}`;
  } catch (e) {
    showError($("#autorunError"), e);
  }
}

function formValues() {
  const f = $("#autorunForm");
  return { ...Object.fromEntries(BOOLS.map((k) => [k, f[k].checked])), ...Object.fromEntries(FIELDS.map((k) => [k, f[k].value])) };
}

export function initAutorun() {
  const f = $("#autorunForm");
  for (const k of ["blueBook", "contacts", "email"]) f[k].addEventListener("change", syncFields);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    showError($("#autorunError"), null);
    try {
      const r = await api.autorunSave(formValues());
      fill(r.settings);
      show("#autorunSaved", true);
      setTimeout(() => show("#autorunSaved", false), 2000);
    } catch (err) {
      showError($("#autorunError"), err);
    }
  });
  $("#autorunRun").addEventListener("click", async () => {
    showError($("#autorunError"), null);
    try {
      await api.autorunSave(formValues()); // run what the card shows
      renderState(await api.autorunRun());
    } catch (err) {
      showError($("#autorunError"), err);
    }
  });
  $("#autorunStop").addEventListener("click", () => api.autorunStop().then(renderState));
  api.onAutorunUpdate(renderState);
}
