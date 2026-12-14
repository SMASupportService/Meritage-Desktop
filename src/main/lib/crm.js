// Pure rules for talking to the Orchard CRM: its address, its error messages, which contact fields
// an edit changed, searching and merging the downloaded contacts. No Electron or network here.

/** Fields the desktop may change (PATCH /desktop/contacts/{id}); the CRM ignores anything else. */
const EDITABLE = [
  "contact_name", "email", "phone", "company_name", "contact_type", "company_position", "status",
  "relationship_owner", "overview", "call_outlines_notes", "tags",
];

/** The contact types the CRM's own form offers. */
const CONTACT_TYPES = ["Client", "Referrer", "Buyer", "Seller", "Affiliate"];

/** The statuses the CRM offers (crm_vue helpers/recordOptions.ts, CONTACT_STATUS_OPTIONS). */
const CONTACT_STATUSES = ["Active", "Inactive", "Prospect"];

/** The company positions the CRM offers, grouped (crm_vue helpers/companyPositions.ts). */
const POSITION_GROUPS = [
  { label: "Company Lead", positions: ["Main Contact"] },
  { label: "Executive / C-Suite", positions: [
    "CEO (Chief Executive Officer)", "COO (Chief Operating Officer)", "CFO (Chief Financial Officer)",
    "CTO (Chief Technology Officer)", "CMO (Chief Marketing Officer)", "CIO (Chief Information Officer)",
    "CHRO / CPO (Chief People Officer)", "CLO / General Counsel", "CRO (Chief Revenue Officer)",
    "President", "Managing Director", "Founder", "Co-founder",
  ] },
  { label: "Senior Leadership", positions: [
    "Executive Vice President", "Senior Vice President", "Vice President", "Head of Department",
    "Country Manager", "Regional Manager",
  ] },
  { label: "Middle Management", positions: [
    "Director", "Senior Manager", "Manager", "Assistant Manager", "Team Lead", "Supervisor",
    "Project Manager", "Program Manager",
  ] },
  { label: "Individual Contributor", positions: [
    "Intern", "Trainee", "Junior", "Associate", "Specialist", "Analyst", "Officer", "Senior Specialist",
    "Lead", "Principal", "Staff", "Consultant", "Expert",
  ] },
];

/**
 * Every tag on the downloaded contacts, once each (case-insensitive), sorted. The CRM's own tag
 * list (GET /contacts/tags) is outside what a desktop token may call.
 */
function tagNames(list) {
  const seen = new Map();
  for (const c of list) {
    for (const t of Array.isArray(c?.tags) ? c.tags : []) {
      const name = String(t ?? "").trim();
      if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/**
 * The CRM API base, from what someone typed: "api.orchard-crm.com", "https://x/api/v1/", ...
 * Always ends in /api/v1, no trailing slash. Plain http only for this computer.
 */
function apiBase(input) {
  let s = String(input ?? "").trim();
  if (!s) throw new Error("Enter the CRM address, e.g. https://api.orchard-crm.com");
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let url;
  try { url = new URL(s); } catch { throw new Error(`"${input}" is not a web address.`); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !local) throw new Error("Use an https:// address (plain http only for localhost).");
  let path = url.pathname.replace(/\/+$/, "");
  if (!/\/api\/v1$/i.test(path)) path = `${path}/api/v1`;
  return `${url.origin}${path}`;
}

/**
 * The CRM environments with their API base, each address taken from its environment variable when
 * set. `env` is process.env (passed in so this stays testable).
 */
function crmEnvironments(defs, env) {
  return defs.map(({ id, label, url, envVar }) => ({ id, label, envVar, baseUrl: apiBase(env[envVar] || url) }));
}

/**
 * The environment the sign-in form starts on: CRM_ENV when it names one, otherwise Development
 * while developing (`npm start`) and Live in the installed app.
 */
function defaultCrmEnvironment(envs, env, isPackaged) {
  const wanted = String(env.CRM_ENV ?? "").trim().toLowerCase();
  if (wanted && envs.some((e) => e.id === wanted)) return wanted;
  if (wanted) throw new Error(`CRM_ENV="${env.CRM_ENV}" is not one of: ${envs.map((e) => e.id).join(", ")}.`);
  return isPackaged ? "live" : "development";
}

/**
 * A readable message for a failed CRM call. `signedIn`: the call carried a token, so a 401 means
 * the sign-in ended; without one (signing in) it means a wrong email or password.
 */
function apiError(status, body, { signedIn = true } = {}) {
  const msg = body?.message;
  if (status === 401) return signedIn ? "Your CRM sign-in has ended. Sign in again." : msg || "Wrong email or password.";
  if (status === 403) return msg || "You don't have permission to do that in the CRM.";
  if (status === 422) {
    const fields = body?.data ?? body?.errors;
    const first = fields && Object.values(fields).flat()[0];
    return first || msg || "The CRM did not accept those values.";
  }
  if (status === 429) return "Too many requests to the CRM. Wait a minute and try again.";
  if (status >= 500) return `The CRM had a problem (${status}). Try again later.`;
  return msg || `CRM request failed (${status}).`;
}

const norm = (v) => (Array.isArray(v) ? v.map(String).join("\n") : v == null ? "" : String(v).trim());

/**
 * Only the fields an edit actually changed, in the shape the CRM takes. Empty text becomes null
 * (clears the field); tags are compared as a set. Returns {} when nothing changed.
 */
function changedFields(original, edited) {
  const out = {};
  for (const k of EDITABLE) {
    if (!(k in edited)) continue;
    if (k === "tags") {
      const next = [...new Set((edited.tags ?? []).map((t) => String(t).trim()).filter(Boolean))];
      const before = [...(original.tags ?? [])].map((t) => t.toLowerCase()).sort().join("\n");
      if (next.map((t) => t.toLowerCase()).sort().join("\n") !== before) out.tags = next;
      continue;
    }
    // Fields without a top-level copy (overview, notes) are read from the CRM's full record.
    const before = k in original ? original[k] : original.details?.[k];
    if (norm(edited[k]) !== norm(before)) out[k] = norm(edited[k]) || null;
  }
  return out;
}

/** "Buyers, CPA ,buyers" -> ["Buyers", "CPA"] (case-insensitive duplicates dropped). */
function parseTags(text) {
  const seen = new Set();
  return String(text ?? "").split(",").map((t) => t.trim()).filter((t) => {
    const k = t.toLowerCase();
    if (!t || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Contacts matching every word of the search, in name, email, phone, company, type or tags. */
function searchContacts(list, text, type = "") {
  const words = String(text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((c) => {
    if (type === "none" ? c.contact_type : type && c.contact_type !== type) return false;
    if (!words.length) return true;
    const hay = [c.contact_name, c.email, c.phone, c.company_name, c.contact_type, ...(c.tags ?? [])]
      .filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * Apply a sync ("changed since") to the downloaded list: changed contacts replace their old copy,
 * new ones are added, archived ones (archived_at set) are removed. Sorted by name.
 */
function mergeContacts(list, changed) {
  const byId = new Map(list.map((c) => [c.id, c]));
  for (const c of changed) {
    if (c.archived_at) byId.delete(c.id);
    else byId.set(c.id, c);
  }
  return sortContacts([...byId.values()]);
}

const sortContacts = (list) =>
  list.sort((a, b) => String(a.contact_name ?? "").localeCompare(String(b.contact_name ?? ""), undefined, { sensitivity: "base" }) || a.id - b.id);

/** The fields a new contact may be created with from the desktop. */
const NEW_CONTACT_FIELDS = ["contact_name", "email", "phone", "company_name", "contact_type"];

/**
 * The body for POST /desktop/contacts: the allowed fields, trimmed, empty ones left out, a type
 * only from CONTACT_TYPES, plus `tags`. Throws when there is no name (the CRM requires one) or
 * the email is not an address.
 */
function newContactFields(input, tags = []) {
  const out = {};
  for (const k of NEW_CONTACT_FIELDS) {
    const v = norm(input?.[k]);
    if (v) out[k] = v;
  }
  if (out.email) out.email = out.email.toLowerCase();
  if (out.contact_type && !CONTACT_TYPES.includes(out.contact_type)) delete out.contact_type;
  if (!out.contact_name) throw new Error(`A name is needed to add ${out.email || "this contact"} to the CRM.`);
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new Error(`"${out.email}" is not an email address.`);
  const t = tags.map((x) => norm(x)).filter(Boolean);
  if (t.length) out.tags = t;
  return out;
}

module.exports = { NEW_CONTACT_FIELDS, newContactFields, EDITABLE, CONTACT_TYPES, CONTACT_STATUSES, POSITION_GROUPS, tagNames, apiBase, crmEnvironments, defaultCrmEnvironment, apiError, changedFields, parseTags, searchContacts, mergeContacts, sortContacts };
