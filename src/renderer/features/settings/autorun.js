// The Settings page's "Automatic start" card: open the app at login and run the Blue Book jobs, the
// CRM contacts research agent and the PE outreach scan, one after another; "Run now" tries it.
// Also the weekday schedule, and whether the last run was reported to Orchard.
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";

const STATUS = { queued: "Waiting", running: "Running", done: "Done", skipped: "Skipped", failed: "Failed", stopped: "Stopped" };
const BOOLS = ["startAtLogin", "blueBook", "contacts", "email"];
const FIELDS = ["searchLocation", "searchTrades", "searchMaxPages", "jobLimit", "contactsLimit", "emailLimit"];
const SECTIONS = ["scheduleEnabled", "blueBook", "contacts", "email"];
const dayBoxes = () => [...$("#autorunForm").querySelectorAll("input[name=scheduleDay]")];

function fill(s) {
  const f = $("#autorunForm");
  for (const k of BOOLS) f[k].checked = !!s[k];
  for (const k of FIELDS) f[k].value = s[k] ?? "";
  const sched = s.schedule ?? {};
  f.scheduleEnabled.checked = !!sched.enabled;
  for (const box of dayBoxes()) box.checked = (sched.days ?? []).includes(Number(box.value));
  f.scheduleTime.value = sched.time ?? "07:00";
  syncFields();
}

const when = (iso) => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** Each service's fields are only usable when it is ticked. */
function syncFields() {
  const f = $("#autorunForm");
  for (const k of SECTIONS) {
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
  const c = st?.checkin;
  const box = $("#autorunCheckin");
  box.className = `muted-text${c ? ` ${c.status}` : " hidden"}`;
  box.textContent = !c ? "" : c.status === "sending" ? "Reporting to Orchard…" : c.note;
  $("#autorunNext").textContent = st?.nextScheduledRun ? `Next run: ${when(st.nextScheduledRun)}` : "";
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
  return {
    ...Object.fromEntries(BOOLS.map((k) => [k, f[k].checked])),
    ...Object.fromEntries(FIELDS.map((k) => [k, f[k].value])),
    schedule: {
      enabled: f.scheduleEnabled.checked,
      days: dayBoxes().filter((b) => b.checked).map((b) => Number(b.value)),
      time: f.scheduleTime.value,
    },
  };
}

export function initAutorun() {
  const f = $("#autorunForm");
  for (const k of SECTIONS) f[k].addEventListener("change", syncFields);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    showError($("#autorunError"), null);
    try {
      const r = await api.autorunSave(formValues());
      fill(r.settings);
      renderState(r.state);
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
