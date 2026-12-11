// The Contacts page's research agent dialog: start a run on the current list, watch suggestions
// arrive, approve or reject each one (values can be corrected first), then save the approved ones
// to the environment chosen, with a confirmation for Live. The work happens in the main process
// (contactResearch.service.js); this file only shows it.
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { loadContacts } from "./contacts.js";

const FIELD_LABELS = { email: "Email", phone: "Phone", contact_type: "Type" };
const TYPES = ["Referrer", "Seller", "Buyer"];
const STATUS_TEXT = {
  queued: "Waiting…", researching: "Researching…", nothing: "Nothing to change.", skipped: "Not researched (stopped).",
};

let run = { running: false, items: [] }; // last research:update
let crm = null; // crm:status when the dialog opened
/** `${id}:${field}` -> { approved, value } — the user's decisions, kept across updates. */
const decisions = new Map();
const drawn = new Map(); // id -> JSON of what its rows show, to redraw only what changed

const key = (id, field) => `${id}:${field}`;
const canEdit = () => !!crm?.user?.permissions?.contacts?.edit;
const envOf = (id) => crm?.environments?.find((e) => e.id === id);

function decision(id, s) {
  const k = key(id, s.field);
  if (!decisions.has(k)) decisions.set(k, { approved: false, value: s.suggested });
  return decisions.get(k);
}

/** The source note, with any web addresses in it as links that open in the browser. */
function sourceNode(source) {
  if (!source) return null;
  const div = el("div");
  for (const part of source.split(/(https?:\/\/[^\s)]+)/i)) {
    if (!/^https?:\/\//i.test(part)) { if (part) div.append(part); continue; }
    const url = part.replace(/[.,;]+$/, "");
    const a = el("a", { textContent: url, title: "Open in your browser" });
    a.addEventListener("click", () => api.openExternal(url));
    div.append(a, part.slice(url.length));
  }
  return div;
}

function contactCell(item, rows) {
  const state = item.error ? el("small", { className: "state bad", textContent: item.error })
    : item.saveError ? el("small", { className: "state bad", textContent: item.saveError })
    : item.note ? el("small", { textContent: item.note }) : null;
  return el("td", { className: "contact-cell", rowSpan: rows },
    el("div", { textContent: item.name.trim() || "(no name)" }),
    el("small", { textContent: [item.company, `#${item.id}`].filter(Boolean).join(" · ") }),
    state);
}

function suggestionRow(item, s, first, rows) {
  const d = decision(item.id, s);
  const savedIn = Object.entries(item.saved ?? {}).filter(([, f]) => f?.includes(s.field)).map(([env]) => envOf(env)?.label ?? env);
  let input;
  if (s.field === "contact_type") {
    input = el("select", { className: "suggested" }, ...TYPES.map((t) => el("option", { value: t, textContent: t })));
  } else {
    input = el("input", { className: "suggested", type: s.field === "email" ? "email" : "text" });
  }
  input.value = d.value;
  input.addEventListener("input", () => { d.value = input.value; });
  input.addEventListener("change", () => { d.value = input.value; });
  const box = el("input", { type: "checkbox", checked: d.approved, disabled: !canEdit(), title: "Approve this change" });
  const tr = el("tr", { className: d.approved ? "" : "rejected" });
  box.addEventListener("change", () => { d.approved = box.checked; tr.classList.toggle("rejected", !box.checked); updateApplyButton(); });
  tr.append(
    ...(first ? [contactCell(item, rows)] : []),
    el("td", { textContent: FIELD_LABELS[s.field] ?? s.field }),
    el("td", { className: s.current ? "" : "muted", textContent: s.current || "—" }),
    el("td", {}, input),
    el("td", { className: "why" }, s.reason ? el("div", { textContent: s.reason }) : null, sourceNode(s.source)),
    el("td", {}, el("label", { className: "check" }, box, "Approve"),
      savedIn.length ? el("small", { className: "state ok", textContent: `Saved to ${savedIn.join(", ")}` }) : null),
  );
  return tr;
}

function itemBody(item) {
  const body = el("tbody");
  body.dataset.id = String(item.id);
  if (item.status !== "done" || !item.suggestions.length) {
    body.append(el("tr", {}, contactCell(item, 1),
      el("td", { colSpan: 5, className: "muted", textContent: item.status === "error" ? "Research failed." : STATUS_TEXT[item.status] ?? item.status })));
    return body;
  }
  item.suggestions.forEach((s, i) => body.append(suggestionRow(item, s, i === 0, item.suggestions.length)));
  return body;
}

function render(state) {
  run = state;
  const has = run.items.length > 0;
  show("#researchSetup", !has);
  show("#researchReview", has);
  show("#researchProgress", run.running);
  const done = run.items.filter((i) => !["queued", "researching"].includes(i.status)).length;
  $("#researchProgressText").textContent = run.stopping ? "Stopping…" : `Researching ${done} of ${run.items.length} contacts${run.agent ? ` with ${run.agent}` : ""}…`;
  const found = run.items.reduce((n, i) => n + i.suggestions.length, 0);
  const skipped = run.skippedEdited === null ? " · this CRM can't list edited contacts, none skipped"
    : run.skippedEdited ? ` · ${run.skippedEdited.toLocaleString()} already edited in the CRM skipped` : "";
  $("#researchSummary").textContent = `${found} suggestion${found === 1 ? "" : "s"} for ${run.items.length} contact${run.items.length === 1 ? "" : "s"}${skipped}`;
  showError($("#researchError"), run.error);
  for (const b of ["#researchApproveAll", "#researchRejectAll"]) $(b).disabled = !canEdit();
  $("#researchNew").disabled = run.running;

  const table = $("#researchRows").closest("table");
  if (!has) { table.querySelectorAll("tbody").forEach((b) => b.id !== "researchRows" && b.remove()); drawn.clear(); }
  for (const item of run.items) {
    const json = JSON.stringify(item);
    if (drawn.get(item.id) === json) continue;
    drawn.set(item.id, json);
    const next = itemBody(item);
    const old = table.querySelector(`tbody[data-id="${item.id}"]`);
    if (old) old.replaceWith(next); else table.append(next);
  }
  updateApplyButton();
}

function approvals() {
  const byId = new Map();
  for (const item of run.items) {
    for (const s of item.suggestions) {
      const d = decisions.get(key(item.id, s.field));
      if (!d?.approved) continue;
      byId.set(item.id, { ...(byId.get(item.id) ?? {}), [s.field]: d.value });
    }
  }
  return [...byId].map(([id, fields]) => ({ id, fields }));
}

function updateApplyButton() {
  const n = approvals().reduce((t, a) => t + Object.keys(a.fields).length, 0);
  const env = envOf($("#researchEnv").value);
  $("#researchApply").textContent = n ? `Save ${n} approved change${n === 1 ? "" : "s"} to ${env?.label ?? "the CRM"}` : "Save approved changes";
  $("#researchApply").disabled = !n || run.running || !canEdit();
}

function setAll(approved) {
  for (const item of run.items) for (const s of item.suggestions) decision(item.id, s).approved = approved;
  drawn.clear();
  render(run);
}

function environmentChanged() {
  const id = $("#researchEnv").value;
  const other = id !== crm?.environment;
  show("#researchCreds", other);
  const env = envOf(id);
  $("#researchEnvHint").textContent = other
    ? `You're signed in to ${envOf(crm?.environment)?.label ?? "another CRM"}. Your ${env?.label} sign-in is used for this save only. Contacts are matched there by email, or by name and company; ones that can't be matched are skipped.`
    : `Saves to ${env?.label ?? "this CRM"} (${env?.baseUrl ?? ""}), the CRM you're signed in to.`;
  updateApplyButton();
}

async function scope() {
  const text = $("#contactSearch").value.trim();
  const type = $("#contactType").value;
  const { total } = await api.crmContacts({ text, type, limit: 1 });
  const filters = [text && `search “${text}”`, type && `type ${type === "none" ? "“No type”" : type}`].filter(Boolean);
  $("#researchScope").textContent = `From the current list: ${total.toLocaleString()} contact${total === 1 ? "" : "s"}${filters.length ? ` (${filters.join(", ")})` : ""}, in list order. Change the search or type filter on the Contacts page to choose others.`;
}

async function openDialog() {
  crm = await api.crmStatus();
  const sel = $("#researchEnv");
  sel.replaceChildren(...(crm.environments ?? []).map((e) => el("option", { value: e.id, textContent: e.label })));
  sel.value = crm.environment ?? sel.value;
  show("#researchApplyForm", canEdit());
  environmentChanged();
  showError($("#researchError"), null);
  await scope().catch(() => {});
  drawn.clear();
  render(await api.researchStatus());
  $("#researchDialog").showModal();
}

async function startRun(e) {
  e.preventDefault();
  const f = $("#researchSetup");
  showError($("#researchError"), null);
  decisions.clear();
  try {
    render(await api.researchStart({
      text: $("#contactSearch").value.trim(),
      type: $("#contactType").value,
      fillMissing: f.fillMissing.checked,
      fixTypes: f.fixTypes.checked,
      skipEdited: f.skipEdited.checked,
      limit: Number(f.limit.value),
    }));
  } catch (err) {
    showError($("#researchError"), err);
  }
}

/** Ask before saving to Live; resolves true when confirmed. */
function confirmLive(count) {
  const dlg = $("#liveConfirm");
  $("#liveConfirmText").textContent = `Save ${count} approved change${count === 1 ? "" : "s"} to the Live CRM (${envOf("live")?.baseUrl ?? ""})?`;
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "confirm"), { once: true }));
}

async function applyApproved(e) {
  e.preventDefault();
  const list = approvals();
  const count = list.reduce((t, a) => t + Object.keys(a.fields).length, 0);
  if (!count) return;
  const f = $("#researchApplyForm");
  const environment = f.environment.value;
  if (environment === "live" && !(await confirmLive(count))) return;
  const btn = $("#researchApply");
  btn.disabled = true;
  btn.textContent = "Saving…";
  showError($("#researchError"), null);
  try {
    const res = await api.researchApply({
      environment, approvals: list, confirmLive: environment === "live",
      email: f.email.value, password: f.password.value,
    });
    f.password.value = "";
    const ok = res.results.filter((r) => r.ok).length;
    const failed = res.results.filter((r) => !r.ok);
    // Saved fields are no longer pending.
    for (const r of res.results.filter((x) => x.ok)) {
      for (const [k, d] of decisions) if (k.startsWith(`${r.id}:`)) d.approved = false;
    }
    $("#researchEnvHint").textContent = `Saved ${ok} contact${ok === 1 ? "" : "s"} to ${res.label}.` +
      (failed.length ? ` ${failed.length} not saved (see the contacts marked in red).` : "");
    drawn.clear();
    render(await api.researchStatus());
    if (environment === crm?.environment) loadContacts();
  } catch (err) {
    showError($("#researchError"), err);
  } finally {
    updateApplyButton();
  }
}

export function initResearch() {
  $("#researchContacts").addEventListener("click", () => openDialog().catch((err) => showError($("#contactsError"), err)));
  $("#researchClose").addEventListener("click", () => $("#researchDialog").close());
  $("#researchSetup").addEventListener("submit", startRun);
  $("#researchStop").addEventListener("click", () => api.researchStop().then(render));
  $("#researchApproveAll").addEventListener("click", () => setAll(true));
  $("#researchRejectAll").addEventListener("click", () => setAll(false));
  $("#researchNew").addEventListener("click", async () => {
    if (approvals().length && !window.confirm("Drop these suggestions, including approved ones not yet saved?")) return;
    decisions.clear();
    try { render(await api.researchClear()); await scope(); } catch (err) { showError($("#researchError"), err); }
  });
  $("#researchEnv").addEventListener("change", environmentChanged);
  $("#researchApplyForm").addEventListener("submit", applyApproved);
  api.onResearchUpdate((state) => render(state));
}
