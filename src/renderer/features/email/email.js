// The Email page: scan the inbox of the Google account connected to the user's Claude (the
// claude.ai Gmail connector) for private equity outreach, then browse and export what was found.
// There is no sign-in: email.service.js runs Claude Code, which already holds the connection.
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { pageLabel } from "../../shared/lib/format.js";

const PAGE = 200;
let offset = 0;
let status = null;
let current = null; // the result open in the dialog
let reloadTimer;

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
const query = () => ({ text: $("#emailSearch").value.trim(), level: $("#emailLevel").value });

const CONNECTOR_TEXT = {
  connected: "Claude's Gmail connector is connected.",
  "needs-auth": "Claude's Gmail connector needs signing in again: claude.ai → Settings → Connectors → Gmail → reconnect.",
  missing: "Claude has no Gmail connector yet. Add it in claude.ai → Settings → Connectors → Gmail, with the Google account to scan.",
  failed: "Claude Code couldn't reach the Gmail connector. Check that `claude` is signed in with your claude.ai account.",
};

function renderConnector(s) {
  const ok = s.connector === "connected";
  $("#emailConnectorDot").className = `tool-dot ${ok ? "ok" : "warn"}`;
  $("#emailConnectorText").textContent = s.connector === "no-claude"
    ? s.connectorError ?? "Claude Code is not installed."
    : `${CONNECTOR_TEXT[s.connector] ?? s.connector}${ok && s.account ? ` Mailbox: ${s.account}` : ""}`;
  $("#emailScan").disabled = !ok || s.scan.running;
}

function renderScan(scan) {
  show("#emailScan", !scan.running);
  show("#emailStop", scan.running);
  $("#emailStop").disabled = !!scan.stopping;
  $("#emailClear").disabled = scan.running || !scan.found;
  $("#emailScan").textContent = scan.finishedAt ? "Scan again" : "Scan inbox";
  if (status) $("#emailScan").disabled = status.connector !== "connected" || scan.running;
  const read = scan.listed
    ? `${scan.threads.toLocaleString()} of ${(scan.toRead || scan.listed).toLocaleString()} matching threads read`
    : `${scan.threads.toLocaleString()} thread${scan.threads === 1 ? "" : "s"} read`;
  const gaps = [
    scan.fullDays?.length ? `over ${50} matches on ${scan.fullDays.join(", ")}: some may be missing` : "",
    scan.unsearched?.length ? `searches for ${scan.unsearched.join(", ")} failed` : "",
  ].filter(Boolean).join(" · ");
  $("#emailProgress").textContent = scan.running
    ? `${scan.stopping ? "Stopping…" : scan.phase ?? ""} ${read} · ${scan.found.toLocaleString()} outreach found${scan.limit ? ` · limit ${scan.limit.toLocaleString()}` : ""}`
    : scan.finishedAt
      ? `${read} · ${scan.found.toLocaleString()} look like outreach · ${new Date(scan.finishedAt).toLocaleString()}${scan.phase === "Stopped." ? " (stopped early)" : ""}${gaps ? ` · ${gaps}` : ""}`
      : "Scan the inbox to find private equity outreach. Leave “Threads to read” empty for the whole inbox; each page of 20 threads takes a minute or two and uses your Claude plan.";
  showError($("#emailError"), scan.error);
}

function row(r) {
  const tr = el("tr", {},
    el("td", { className: "nowrap", textContent: fmtDate(r.date) }),
    el("td", {}, el("span", { className: `match ${r.level}`, textContent: r.level === "likely" ? "Likely" : "Possible" })),
    el("td", {}, el("div", { textContent: r.fromName || r.fromEmail }), r.fromName ? el("small", { className: "muted-text", textContent: r.fromEmail }) : null),
    el("td", { textContent: r.firm }),
    el("td", { className: "subject" }, el("div", { textContent: r.subject || "(no subject)" }), el("small", { textContent: r.snippet })),
    el("td", { className: "why", textContent: r.reasons.join(" ") }),
  );
  tr.addEventListener("click", () => openMessage(r.uid));
  return tr;
}

const CRM_STATUS = {
  "in-crm": (c) => `Yes: ${c.inCrm.name || "unnamed"}${c.inCrm.type ? ` (${c.inCrm.type})` : ""}`,
  new: () => "New",
  incomplete: () => "New: needs a name",
};

const CRM_TYPES = ["Buyer", "Referrer", "Seller", "Client", "Affiliate"];
// What the user typed or ticked for each new sender, by email; kept across reloads.
const crmEdits = new Map();
const crmPicked = new Set();
let crmShown = ""; // the list last drawn, so progress updates don't redraw while someone types
let crmTarget = null; // { label, id } of the CRM signed in to

/** A new sender's values: what the scan found, with the user's corrections on top. */
const crmValues = (c) => ({ ...c, ...(crmEdits.get(c.email) ?? {}) });

function crmInput(c, field, attrs = {}) {
  const input = el("input", { value: crmValues(c)[field] ?? "", ...attrs });
  input.addEventListener("input", () => {
    crmEdits.set(c.email, { ...(crmEdits.get(c.email) ?? {}), [field]: input.value });
    updateCrmButtons();
  });
  return input;
}

function crmTypeSelect(c) {
  const sel = el("select", {}, el("option", { value: "", textContent: "—" }),
    ...CRM_TYPES.map((t) => el("option", { value: t, textContent: t })));
  sel.value = crmValues(c).contact_type ?? "";
  sel.addEventListener("change", () => crmEdits.set(c.email, { ...(crmEdits.get(c.email) ?? {}), contact_type: sel.value }));
  return sel;
}

function crmRow(c) {
  const dash = (v) => v || "—";
  if (c.status === "in-crm") {
    return el("tr", { className: "muted-row" },
      el("td", {}),
      el("td", { textContent: dash(c.contact_name) }),
      el("td", { textContent: c.email }),
      el("td", { className: "nowrap", textContent: dash(c.phone) }),
      el("td", { textContent: dash(c.company_name) }),
      el("td", { textContent: dash(c.contact_type) }),
      el("td", { className: "crm-status in-crm", textContent: CRM_STATUS["in-crm"](c) }),
    );
  }
  const box = el("input", { type: "checkbox", checked: crmPicked.has(c.email) });
  box.addEventListener("change", () => { if (box.checked) crmPicked.add(c.email); else crmPicked.delete(c.email); updateCrmButtons(); });
  return el("tr", {},
    el("td", {}, box),
    el("td", {}, crmInput(c, "contact_name", { placeholder: "Name (required)" })),
    el("td", { textContent: c.email }),
    el("td", {}, crmInput(c, "phone", { placeholder: "Phone" })),
    el("td", {}, crmInput(c, "company_name", { placeholder: "Company" })),
    el("td", {}, crmTypeSelect(c)),
    el("td", { className: `crm-status ${c.status}`, textContent: CRM_STATUS[c.status](c) }),
  );
}

let crmList = [];
const newSenders = () => crmList.filter((c) => c.status !== "in-crm");

function updateCrmButtons() {
  const picked = newSenders().filter((c) => crmPicked.has(c.email));
  const named = picked.filter((c) => String(crmValues(c).contact_name ?? "").trim());
  const add = $("#emailCrmAdd");
  add.disabled = !crmTarget || !picked.length || named.length < picked.length;
  add.textContent = picked.length ? `Add ${picked.length} to CRM` : "Add selected to CRM";
  add.title = !crmTarget ? "Sign in to the CRM on the Contacts page first."
    : named.length < picked.length ? "Every contact needs a name." : "";
  const all = $("#emailCrmAll");
  all.checked = newSenders().length > 0 && picked.length === newSenders().length;
  all.disabled = !newSenders().length;
}

/** The senders found, prepared as CRM contacts. */
async function loadCrmContacts() {
  const [{ contacts, counts, crmLoaded }, crm] = await Promise.all([api.emailCrmContacts(), api.crmStatus()]);
  crmList = contacts;
  crmTarget = crm.signedIn ? { id: crm.environment, label: crm.environments.find((e) => e.id === crm.environment)?.label ?? crm.baseUrl } : null;
  for (const e of [...crmPicked]) if (!newSenders().some((c) => c.email === e)) crmPicked.delete(e);
  show("#emailCrm", contacts.length > 0);
  const shown = JSON.stringify(contacts.map((c) => [c.email, c.status, c.contact_name, c.phone, c.company_name, c.contact_type]));
  if (shown !== crmShown) {
    crmShown = shown;
    $("#emailCrmRows").replaceChildren(...contacts.map(crmRow));
  }
  $("#emailCrmTarget").textContent = crmTarget
    ? `Adds to the ${crmTarget.label} CRM you're signed in to, tagged "PE outreach". Check the names and types first; contacts already in the CRM are never changed.`
    : "Sign in to the CRM on the Contacts page to add these contacts.";
  updateCrmButtons();
  const parts = [
    `${counts.new + counts.incomplete} new`,
    counts.incomplete ? `${counts.incomplete} without a name (the CRM needs one)` : "",
    `${counts.inCrm} already in the CRM`,
  ].filter(Boolean);
  $("#emailCrmSummary").textContent = `${contacts.length} sender${contacts.length === 1 ? "" : "s"}: ${parts.join(", ")}.`
    + (crmLoaded ? " Matched by email against the contacts downloaded on the Contacts page." : " Sync the Contacts page to check which are already in the CRM.");
  $("#emailCrmExport").disabled = counts.new + counts.incomplete === 0;
}

async function loadRows() {
  const { rows, total, counts } = await api.emailResults({ ...query(), limit: PAGE, offset });
  $("#emailRows").replaceChildren(...rows.map(row));
  $("#emailCount").textContent = total
    ? `${pageLabel(offset, rows.length, total)} · ${counts.likely.toLocaleString()} likely, ${counts.possible.toLocaleString()} possible`
    : status?.scan.running ? "No outreach found yet." : status?.scan.finishedAt ? "No outreach found." : "";
  $("#emailPrev").disabled = offset === 0;
  $("#emailNext").disabled = offset + rows.length >= total;
  $("#emailExport").disabled = !total;
  await loadCrmContacts();
}

export async function loadEmail({ recheck = false } = {}) {
  try {
    if (!status) $("#emailConnectorText").textContent = "Checking Claude's Gmail connector…";
    status = await api.emailStatus({ recheck });
    renderConnector(status);
    renderScan(status.scan);
    await loadRows();
  } catch (e) {
    showError($("#emailError"), e);
  }
}

async function openMessage(uid) {
  const m = await api.emailMessage(uid);
  if (!m) return;
  current = m;
  $("#emailDialogSubject").textContent = m.subject || "(no subject)";
  $("#emailDialogMeta").textContent = `${m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail} · ${m.date ? new Date(m.date).toLocaleString() : ""}${m.firm ? ` · ${m.firm}` : ""}${m.phone ? ` · ${m.phone}` : ""}${m.contactType ? ` · ${m.contactType}` : ""}`;
  $("#emailDialogWhy").textContent = `${m.level === "likely" ? "Likely" : "Possible"} outreach: ${m.reasons.join(" ")}`;
  $("#emailDialogText").textContent = m.snippet;
  $("#emailDialog").showModal();
}

/** Ask before adding to Live; resolves true when confirmed. */
function confirmLive(count) {
  const dlg = $("#emailCrmConfirm");
  $("#emailCrmConfirmText").textContent = `Add ${count} contact${count === 1 ? "" : "s"} to the Live CRM?`;
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "confirm"), { once: true }));
}

async function addToCrm() {
  showError($("#emailError"), null);
  const picked = newSenders().filter((c) => crmPicked.has(c.email)).map(crmValues)
    .map(({ email, contact_name, phone, company_name, contact_type }) => ({ email, contact_name, phone, company_name, contact_type }));
  if (!picked.length || !crmTarget) return;
  const live = crmTarget.id === "live";
  if (live && !(await confirmLive(picked.length))) return;
  const btn = $("#emailCrmAdd");
  btn.disabled = true;
  btn.textContent = "Adding…";
  try {
    const { label, results } = await api.emailAddToCrm({ contacts: picked, confirmLive: live });
    const added = results.filter((r) => r.ok);
    const existed = results.filter((r) => r.exists);
    const failed = results.filter((r) => !r.ok && !r.exists);
    for (const r of [...added, ...existed]) { crmPicked.delete(r.email); crmEdits.delete(r.email); }
    crmShown = "";
    await loadCrmContacts();
    $("#emailCrmSummary").textContent = [
      `Added ${added.length} to the ${label} CRM.`,
      existed.length ? `${existed.length} already there, not changed.` : "",
      failed.length ? `${failed.length} not added.` : "",
    ].filter(Boolean).join(" ");
    if (failed.length) showError($("#emailError"), failed.map((r) => `${r.email}: ${r.error}`).join("\n"));
  } catch (err) {
    showError($("#emailError"), err);
    updateCrmButtons();
  }
}

export function initEmail() {
  $("#emailRecheck").addEventListener("click", () => loadEmail({ recheck: true }));
  $("#emailScan").addEventListener("click", async () => {
    showError($("#emailError"), null);
    const btn = $("#emailScan");
    btn.disabled = true;
    btn.textContent = "Starting…";
    try {
      offset = 0;
      renderScan(await api.emailScan({ limit: Number($("#emailLimit").value) || 0 }));
    } catch (err) {
      showError($("#emailError"), err);
      await loadEmail();
    }
  });
  $("#emailStop").addEventListener("click", () => api.emailStop().then(renderScan));
  $("#emailClear").addEventListener("click", async () => {
    try { renderScan(await api.emailClear()); offset = 0; await loadRows(); } catch (err) { showError($("#emailError"), err); }
  });
  $("#emailSearch").addEventListener("input", () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { offset = 0; loadRows(); }, 200); });
  $("#emailLevel").addEventListener("change", () => { offset = 0; loadRows(); });
  $("#emailPrev").addEventListener("click", () => { offset = Math.max(0, offset - PAGE); loadRows(); });
  $("#emailNext").addEventListener("click", () => { offset += PAGE; loadRows(); });
  $("#emailExport").addEventListener("click", async () => {
    try {
      const r = await api.emailExportCsv(query());
      if (r) $("#emailCount").textContent = `Exported ${r.count.toLocaleString()} to ${r.filePath}`;
    } catch (err) { showError($("#emailError"), err); }
  });
  $("#emailCrmAll").addEventListener("change", () => {
    for (const c of newSenders()) { if ($("#emailCrmAll").checked) crmPicked.add(c.email); else crmPicked.delete(c.email); }
    crmShown = "";
    loadCrmContacts();
  });
  $("#emailCrmAdd").addEventListener("click", addToCrm);
  $("#emailCrmExport").addEventListener("click", async () => {
    try {
      const r = await api.emailExportCrmContacts();
      if (r) $("#emailCrmSummary").textContent = `Exported ${r.count.toLocaleString()} contact${r.count === 1 ? "" : "s"} to ${r.filePath}`;
    } catch (err) { showError($("#emailError"), err); }
  });
  $("#emailDialogClose").addEventListener("click", () => $("#emailDialog").close());
  $("#emailDialogOpen").addEventListener("click", () => { if (current?.link) api.openExternal(current.link); });
  api.onEmailProgress((scan) => {
    if (status) status.scan = scan;
    renderScan(scan);
    if (status && scan.account) { status.account = scan.account; renderConnector(status); }
    loadRows();
  });
}
