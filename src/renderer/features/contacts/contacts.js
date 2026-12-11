// The Contacts page: download every CRM contact, search them, edit one. Signing in happens first,
// for the whole app (features/auth). The CRM token never reaches the page: everything goes
// through api.js to crm.service.js.
import { api, errorText } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { pageLabel } from "../../shared/lib/format.js";
import { contactFormValues } from "../../shared/lib/contactForm.js";

const FIELD_LABELS = {
  contact_name: "name", email: "email", phone: "phone", company_name: "company",
  company_position: "job title", relationship_owner: "relationship owner", overview: "overview",
};

const PAGE = 200;
let offset = 0;
let crm = null; // last crm:status
let editing = null; // the contact open in the dialog
let onSessionEnded = () => {};
let tags = []; // the tags shown in the open dialog

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : "");

/** The sync line and Sync button, from crm:status. Signed out means the CRM ended the sign-in. */
function render(status) {
  crm = status;
  if (!status.signedIn) return void onSessionEnded();
  $("#crmSyncState").textContent = status.syncing
    ? "Downloading contacts…"
    : status.syncedAt
      ? `${status.contacts.toLocaleString()} contacts · synced ${fmtTime(status.syncedAt)}`
      : "Contacts not downloaded yet";
  $("#syncContacts").disabled = status.syncing;
}

async function refreshStatus() {
  render(await api.crmStatus());
}

export async function loadContacts() {
  try {
    await refreshStatus();
    if (!crm?.signedIn) return;
    if (!crm.syncedAt && !crm.syncing) return void syncContacts();
    const { rows, total } = await api.crmContacts({ text: $("#contactSearch").value, type: $("#contactType").value, limit: PAGE, offset });
    $("#contactRows").replaceChildren(...rows.map(row));
    $("#contactCount").textContent = total ? pageLabel(offset, rows.length, total) : "No contacts match.";
    $("#contactPrev").disabled = offset === 0;
    $("#contactNext").disabled = offset + rows.length >= total;
    showError($("#contactsError"), null);
  } catch (e) {
    showError($("#contactsError"), e);
    refreshStatus().catch(() => {}); // a 401 signed out: render() goes back to the sign-in screen
  }
}

function row(c) {
  const tags = el("td", { className: "tags" }, ...(c.tags ?? []).map((t) => el("span", { className: "tag", textContent: t })));
  const tr = el("tr", {},
    el("td", { textContent: c.contact_name ?? "" }),
    el("td", { className: c.contact_type ? "" : "muted", textContent: c.contact_type ?? "—" }),
    el("td", { textContent: c.email ?? "" }),
    el("td", { className: "nowrap", textContent: c.phone ?? "" }),
    el("td", { textContent: c.company_name ?? "" }),
    tags,
    el("td", {}, crm.user?.permissions?.contacts?.edit ? el("button", { className: "ghost small", textContent: "Edit" }) : null));
  tr.addEventListener("click", () => openEditor(c.id));
  return tr;
}

/** Download contacts: everything the first time (or `full`), only changes after that. */
async function syncContacts({ full = false } = {}) {
  render({ ...crm, syncing: true });
  try {
    const r = await api.crmSync({ full });
    render(r);
    offset = 0;
    await loadContacts();
  } catch (e) {
    showError($("#contactsError"), e);
    await refreshStatus().catch(() => {});
  }
}

/** Fill a dropdown with `items` (strings, or {label, positions} groups), keeping `current` selectable. */
function fillSelect(select, items, current) {
  select.replaceChildren(el("option", { value: "", textContent: "—" }));
  const all = [];
  for (const it of items) {
    if (typeof it === "string") { select.append(el("option", { value: it, textContent: it })); all.push(it); continue; }
    const g = el("optgroup", { label: it.label });
    for (const p of it.positions) g.append(el("option", { value: p, textContent: p }));
    select.append(g);
    all.push(...it.positions);
  }
  // A value the CRM holds but the list doesn't offer (an imported title, an old status): keep it.
  const match = all.find((v) => v.toLowerCase() === current.toLowerCase());
  if (current && !match) select.append(el("option", { value: current, textContent: `${current} (current)` }));
  select.value = match ?? current;
}

function renderTags(canEdit) {
  const f = $("#contactForm");
  f.tags.value = tags.join(", ");
  $("#tagChips").replaceChildren(...tags.map((t) => {
    const chip = el("span", { className: "tag-chip", textContent: t });
    if (canEdit) {
      const x = el("button", { type: "button", textContent: "×", title: `Remove ${t}` });
      x.addEventListener("click", () => { tags = tags.filter((v) => v !== t); renderTags(true); });
      chip.append(x);
    }
    return chip;
  }));
}

/** Add what is typed in the tag box, using the existing tag's spelling when there is one. */
function addTypedTag() {
  const input = $("#tagInput");
  const name = input.value.replace(/,/g, " ").trim();
  input.value = "";
  if (!name) return;
  const known = [...$("#tagOptions").options].map((o) => o.value).find((v) => v.toLowerCase() === name.toLowerCase());
  const tag = known ?? name;
  if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  renderTags(true);
}

async function openEditor(id) {
  const [c, options] = await Promise.all([api.crmContact(id), api.crmContactOptions()]);
  if (!c) return;
  editing = c;
  const f = $("#contactForm");
  const canEdit = !!crm.user?.permissions?.contacts?.edit;
  // Imported contacts often hold their data under the source's own names (first_name, cell_phone,
  // companyName…): empty standard fields are filled from those and marked.
  const { values, filled } = contactFormValues(c);
  fillSelect(f.contact_type, options.contactTypes, values.contact_type);
  fillSelect(f.company_position, options.positionGroups, values.company_position);
  fillSelect(f.status, options.statuses, values.status);
  for (const k of ["contact_name", "contact_type", "email", "phone", "company_name", "company_position", "status", "relationship_owner", "overview"]) {
    if (f[k].tagName !== "SELECT") f[k].value = values[k];
    f[k].disabled = !canEdit;
    f[k].classList.toggle("from-source", filled.includes(k));
  }
  $("#tagOptions").replaceChildren(...options.tags.map((t) => el("option", { value: t })));
  tags = [...(c.tags ?? [])];
  renderTags(canEdit);
  $("#tagInput").value = "";
  $("#tagInput").disabled = !canEdit;
  $("#contactSave").classList.toggle("hidden", !canEdit);
  $("#contactDialogTitle").textContent = canEdit ? "Edit contact" : "Contact";
  $("#contactMeta").textContent = `#${c.id} · ${c.source ?? "CRM"} · updated ${fmtTime(c.updated_at)}`;
  $("#contactRaw").textContent = JSON.stringify(c.details ?? {}, null, 2);
  const hint = $("#contactFilled");
  hint.textContent = filled.length
    ? `Filled from the ${c.source ?? "import"} data: ${filled.map((k) => FIELD_LABELS[k] ?? k).join(", ")}.` +
      (canEdit ? " Save to store these in the CRM's standard fields." : "")
    : "";
  hint.classList.toggle("hidden", !filled.length);
  showError($("#contactFormError"), null);
  $("#contactDialog").showModal();
}

async function saveEditor(e) {
  e.preventDefault();
  addTypedTag(); // a tag typed but not yet added still counts
  const f = $("#contactForm");
  const edited = Object.fromEntries(
    ["contact_name", "contact_type", "email", "phone", "company_name", "company_position", "status", "relationship_owner", "tags", "overview"]
      .map((k) => [k, f[k].value]),
  );
  const save = $("#contactSave");
  save.disabled = true;
  try {
    const r = await api.crmUpdateContact(editing.id, edited);
    $("#contactDialog").close();
    if (r.changed) await loadContacts();
  } catch (err) {
    showError($("#contactFormError"), err);
    if (/sign in again/i.test(errorText(err))) { $("#contactDialog").close(); onSessionEnded(); }
  } finally {
    save.disabled = false;
  }
}

/** Forget the shown contacts (on sign-out, so the next user starts clean). */
export function resetContacts() {
  crm = null;
  offset = 0;
  $("#contactRows").replaceChildren();
  $("#contactCount").textContent = "";
  $("#crmSyncState").textContent = "";
  showError($("#contactsError"), null);
}

/** sessionEnded: called when the CRM ends the sign-in (back to the sign-in screen). */
export function initContacts({ sessionEnded }) {
  onSessionEnded = sessionEnded;
  $("#syncContacts").addEventListener("click", () => syncContacts());
  let timer;
  $("#contactSearch").addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { offset = 0; loadContacts(); }, 200);
  });
  $("#contactType").addEventListener("change", () => { offset = 0; loadContacts(); });
  $("#contactPrev").addEventListener("click", () => { offset = Math.max(0, offset - PAGE); loadContacts(); });
  $("#contactNext").addEventListener("click", () => { offset += PAGE; loadContacts(); });
  $("#contactForm").addEventListener("submit", saveEditor);
  $("#contactCancel").addEventListener("click", () => $("#contactDialog").close());
  const tagInput = $("#tagInput");
  tagInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTypedTag(); }
    else if (e.key === "Backspace" && !tagInput.value && tags.length) { tags.pop(); renderTags(true); }
  });
  // Picking a suggestion fills the input in one go (no key event): add it straight away.
  tagInput.addEventListener("input", (e) => {
    if (!e.inputType || e.inputType === "insertReplacementText") {
      if ([...$("#tagOptions").options].some((o) => o.value === tagInput.value)) addTypedTag();
    }
  });
  $("#tagBox").addEventListener("click", () => { if (!tagInput.disabled) tagInput.focus(); });
  api.onCrmProgress(({ loaded, total }) => {
    $("#crmSyncState").textContent = `Downloading contacts… ${loaded.toLocaleString()} of ${total.toLocaleString()}`;
  });
}
