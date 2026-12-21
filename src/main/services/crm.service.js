// The Orchard CRM connection: sign in, download every contact, keep them current, save edits.
//
// The CRM hands out a token that only works on its /desktop endpoints and expires (30 days by
// default). It is kept encrypted with the OS keychain in userData/crm-session.json and never
// leaves the main process: the page gets the user's name and permissions, not the token.
// Contacts are held in memory only (no copy of the CRM on disk) and downloaded again each run.
const { app, net, safeStorage } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CRM_ENVIRONMENTS } = require("../config");
const { sameContact } = require("../lib/contactResearch");
const { CONTACT_TYPES, CONTACT_STATUSES, POSITION_GROUPS, tagNames, crmEnvironments, defaultCrmEnvironment, apiError, changedFields, parseTags, searchContacts, mergeContacts, sortContacts, newContactFields } = require("../lib/crm");

const file = () => path.join(app.getPath("userData"), "crm-session.json");
const PER_PAGE = 1000; // the CRM's maximum
const TIMEOUT_MS = 60_000;

/** The live, staging and development CRMs, with addresses from the environment variables. */
const environments = () => crmEnvironments(CRM_ENVIRONMENTS, process.env);
const environmentOf = (baseUrl) => environments().find((e) => e.baseUrl === baseUrl)?.id ?? null;

/** { baseUrl, token, user, expiresAt } or null. */
let session;
/** { list, syncedAt, syncing } */
const cache = { list: [], syncedAt: null, syncing: null };

function loadSession() {
  if (session !== undefined) return session;
  session = null;
  try {
    const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
    const token = safeStorage.decryptString(Buffer.from(saved.tokenEnc, "base64"));
    if (token && (!saved.expiresAt || new Date(saved.expiresAt) > new Date())) {
      session = { baseUrl: saved.baseUrl, token, user: saved.user, expiresAt: saved.expiresAt };
    }
  } catch { /* none saved, or unreadable: signed out */ }
  return session;
}

function saveSession(s) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("OS encryption is unavailable, so the CRM sign-in can't be saved safely.");
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({
    baseUrl: s.baseUrl,
    user: s.user,
    expiresAt: s.expiresAt,
    tokenEnc: safeStorage.encryptString(s.token).toString("base64"),
  }, null, 2));
  session = s;
}

function clearSession() {
  session = null;
  cache.list = [];
  cache.syncedAt = null;
  try { fs.rmSync(file(), { force: true }); } catch { /* already gone */ }
}

/**
 * One CRM call. A 401 means the token was revoked or expired: sign out locally too.
 *
 * Uses Electron's net.fetch (Chromium's network stack), not Node's fetch: with `php artisan serve`
 * (Connection: close, no Content-Length) Node's fetch crashed the whole main process with
 * "AssertionError: assert(!this.paused)" in undici while downloading a page of contacts.
 */
async function request(method, pathAndQuery, body, { baseUrl, token } = loadSession() ?? {}) {
  if (!baseUrl) throw new Error("Sign in to the CRM first.");
  let res;
  try {
    res = await net.fetch(`${baseUrl}${pathAndQuery}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`Can't reach the CRM at ${baseUrl} (${e.name === "TimeoutError" ? "timed out" : e.message}).`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Only the saved sign-in ends here: a token for another environment (pushChanges) is not it.
    if (res.status === 401 && token && token === session?.token) clearSession();
    throw Object.assign(new Error(apiError(res.status, data, { signedIn: !!token })), { status: res.status, body: data });
  }
  return data;
}

/** What the page shows: signed in or not, who, and how many contacts are downloaded. */
function status() {
  const s = loadSession();
  const envs = environments();
  return {
    signedIn: !!s,
    environments: envs.map(({ id, label, baseUrl }) => ({ id, label, baseUrl })),
    // The one signed in to (null if its address has since changed), else the default.
    environment: s ? environmentOf(s.baseUrl) : defaultCrmEnvironment(envs, process.env, app.isPackaged),
    baseUrl: s?.baseUrl ?? null,
    user: s?.user ?? null,
    expiresAt: s?.expiresAt ?? null,
    contacts: cache.list.length,
    syncedAt: cache.syncedAt,
    syncing: !!cache.syncing,
  };
}

/** Signs in to one environment ("live", "staging" or "development"). */
async function login({ environment, email, password }) {
  const env = environments().find((e) => e.id === environment);
  if (!env) throw new Error("Choose the CRM environment to sign in to.");
  const { baseUrl } = env;
  if (!email || !password) throw new Error("Enter your CRM email and password.");
  const data = await request("POST", "/desktop/auth/login",
    { email: String(email).trim(), password: String(password), device_name: `Meritage Desktop (${os.hostname()})` },
    { baseUrl });
  clearSession();
  saveSession({ baseUrl, token: data.token, user: data.user, expiresAt: data.expires_at });
  return status();
}

/** Whether a CRM sign-in is saved and not expired. The app is locked until there is one. */
const isSignedIn = () => !!loadSession();

/**
 * At startup: ask the CRM whether the saved sign-in still works, and refresh the user's name and
 * permissions. A revoked or expired token (401) signs out here too. If the CRM can't be reached,
 * the saved sign-in is kept so the rest of the app still works offline.
 */
async function verify() {
  const s = loadSession();
  if (!s) return status();
  try {
    const me = await request("GET", "/desktop/auth/me");
    saveSession({ ...s, user: me.user ?? s.user, expiresAt: me.expires_at ?? s.expiresAt });
    return { ...status(), verified: true };
  } catch (e) {
    return { ...status(), verified: false, verifyError: e.message };
  }
}

/** Sign out: revoke the token on the CRM (if it's reachable) and forget it here either way. */
async function logout() {
  if (loadSession()) await request("POST", "/desktop/auth/logout").catch(() => {});
  clearSession();
  return status();
}

/**
 * Download contacts. The first time (or with full: true) every page; after that only what changed
 * since the last sync, archived ones included so they drop out. onProgress({ loaded, total }).
 */
function sync({ full = false } = {}, onProgress = () => {}) {
  cache.syncing ??= (async () => {
    const since = !full && cache.syncedAt ? cache.syncedAt : null;
    const fresh = [];
    let page = 1;
    let syncedAt = null;
    for (;;) {
      const q = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
      if (since) q.set("updated_since", since);
      const { data, meta } = await request("GET", `/desktop/contacts?${q}`);
      fresh.push(...data);
      syncedAt ??= meta.synced_at; // the first page's time: nothing changed before it is missed
      onProgress({ loaded: fresh.length, total: meta.total });
      if (!meta.next_page) break;
      page = meta.next_page;
    }
    cache.list = since ? mergeContacts(cache.list, fresh) : sortContacts(fresh);
    cache.syncedAt = syncedAt;
    return { changed: fresh.length, ...status() };
  })().finally(() => { cache.syncing = null; });
  return cache.syncing;
}

/** A page of the downloaded contacts, searched on this computer. */
function contacts({ text = "", type = "", limit = 200, offset = 0 } = {}) {
  const rows = searchContacts(cache.list, text, type);
  return { rows: rows.slice(offset, offset + limit), total: rows.length };
}

/** Choices for the edit form's dropdowns: the CRM's fixed lists, and the tags in use. */
const contactOptions = () => ({
  contactTypes: CONTACT_TYPES,
  statuses: CONTACT_STATUSES,
  positionGroups: POSITION_GROUPS,
  tags: tagNames(cache.list),
});

/** One downloaded contact in full (every CRM field, under `details`). */
const contact = (id) => cache.list.find((c) => c.id === id) ?? null;

/**
 * Save an edit. Only the fields that changed are sent; the CRM's answer replaces the downloaded
 * copy. `edited.tags` may be a comma-separated string.
 */
async function updateContact(id, edited) {
  const original = contact(id);
  if (!original) throw new Error("That contact isn't downloaded; sync and try again.");
  const input = { ...edited };
  if (typeof input.tags === "string") input.tags = parseTags(input.tags);
  const fields = changedFields(original, input);
  if (!Object.keys(fields).length) return { changed: false, contact: original };
  const { data } = await request("PATCH", `/desktop/contacts/${encodeURIComponent(id)}`, fields);
  cache.list = mergeContacts(cache.list, [data]);
  return { changed: true, contact: data };
}

/**
 * A contact's deals, opportunities, referrals and buyer target lists (for the research agent),
 * or null when this CRM doesn't offer them yet (an older CRM answers 404).
 */
async function dealHistory(id) {
  try {
    const { data } = await request("GET", `/desktop/contacts/${encodeURIComponent(id)}/deal-history`);
    return data ?? null;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/**
 * Contacts a person already edited in the CRM (web app or a desktop save), as a Map of
 * id -> { edited_at, edited_by }; null when this CRM doesn't offer the list yet (404).
 */
async function editedContacts() {
  try {
    const { data } = await request("GET", "/desktop/contacts/edited");
    return new Map((data ?? []).map((e) => [e.id, e]));
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/** The contact in another CRM that is the same person as `original` (ids differ between CRMs). */
async function findSame(original, auth) {
  try {
    const { data } = await request("GET", `/desktop/contacts/${encodeURIComponent(original.id)}`, null, auth);
    if (sameContact(original, data)) return data;
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  for (const search of [original.email, original.contact_name].map((v) => String(v ?? "").trim()).filter((v) => v.length > 2)) {
    const q = new URLSearchParams({ search, per_page: "50", page: "1" });
    const { data } = await request("GET", `/desktop/contacts?${q}`, null, auth);
    const hits = (data ?? []).filter((c) => sameContact(original, c));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return { ambiguous: hits.length };
  }
  return null;
}

/**
 * Save approved changes to one environment: [{ id, fields }] where id is a downloaded contact.
 * In the environment signed in to, contacts are matched by id. In another one, the user's
 * credentials there sign in just for this push (the token is revoked afterwards, never saved),
 * and each contact is matched by email, or by name and company. Live needs confirmLive.
 * @returns {{ environment, results: { id, ok, skipped?, error?, changed? }[] }}
 */
async function pushChanges({ environment, changes, confirmLive = false, email, password }) {
  const env = environments().find((e) => e.id === environment);
  if (!env) throw new Error("Choose the CRM environment to save to.");
  if (env.id === "live" && confirmLive !== true) throw new Error("Saving to Live needs your confirmation.");
  const s = loadSession();
  if (!s) throw new Error("Sign in to the CRM first.");
  const here = env.baseUrl === s.baseUrl;
  let auth = { baseUrl: s.baseUrl, token: s.token };
  if (!here) {
    if (!email || !password) throw new Error(`Enter your ${env.label} CRM email and password to save there.`);
    const data = await request("POST", "/desktop/auth/login",
      { email: String(email).trim(), password: String(password), device_name: `Meritage Desktop (${os.hostname()}) research push` },
      { baseUrl: env.baseUrl });
    auth = { baseUrl: env.baseUrl, token: data.token };
  }
  const results = [];
  try {
    for (const { id, fields } of changes) {
      const original = contact(id);
      if (!original) { results.push({ id, ok: false, error: "Not downloaded; sync and try again." }); continue; }
      try {
        const target = here ? original : await findSame(original, auth);
        if (!target) { results.push({ id, ok: false, skipped: true, error: `Not found in ${env.label}.` }); continue; }
        if (target.ambiguous) { results.push({ id, ok: false, skipped: true, error: `${target.ambiguous} possible matches in ${env.label}; not changed.` }); continue; }
        const diff = changedFields(target, fields);
        if (!Object.keys(diff).length) { results.push({ id, ok: true, changed: false }); continue; }
        const { data } = await request("PATCH", `/desktop/contacts/${encodeURIComponent(target.id)}`, diff, auth);
        if (here) cache.list = mergeContacts(cache.list, [data]);
        results.push({ id, ok: true, changed: true, targetId: target.id });
      } catch (e) {
        results.push({ id, ok: false, error: e.message });
        if (e.status === 401) break;
      }
    }
  } finally {
    if (!here) await request("POST", "/desktop/auth/logout", null, auth).catch(() => {});
  }
  return { environment: env.id, label: env.label, results };
}

/**
 * Add new contacts to the CRM signed in to: [{ ...fields }] (newContactFields' input). Live needs
 * confirmLive. A contact whose email is already in the CRM is not changed (the CRM answers 409
 * with it). Added and existing contacts join the downloaded list.
 * @returns {{ environment, label, results: { email, ok, id?, exists?, error? }[] }}
 */
async function createContacts({ contacts: list, tags = [], confirmLive = false }) {
  const s = loadSession();
  if (!s) throw new Error("Sign in to the CRM first.");
  const env = environments().find((e) => e.baseUrl === s.baseUrl);
  if (env?.id === "live" && confirmLive !== true) throw new Error("Adding to Live needs your confirmation.");
  const results = [];
  for (const input of list ?? []) {
    const email = String(input?.email ?? "").trim().toLowerCase();
    let body;
    try { body = newContactFields(input, tags); } catch (e) { results.push({ email, ok: false, error: e.message }); continue; }
    try {
      const { data } = await request("POST", "/desktop/contacts", body);
      cache.list = mergeContacts(cache.list, [data]);
      results.push({ email, ok: true, id: data.id });
    } catch (e) {
      if (e.status === 409 && e.body?.data) {
        cache.list = mergeContacts(cache.list, [e.body.data]);
        results.push({ email, ok: false, exists: true, id: e.body.data.id, error: e.message });
      } else {
        results.push({ email, ok: false, error: e.status === 404 || e.status === 405 ? "This CRM can't add contacts from the desktop yet (it needs the latest CRM update)." : e.message });
        if (e.status === 401 || e.status === 404 || e.status === 405) break;
      }
    }
  }
  return { environment: env?.id ?? null, label: env?.label ?? s.baseUrl, results };
}

const PERIODS = new Set(["30d", "90d", "12m", "ytd", "all"]);

/**
 * The Accounting page: the CRM's Stripe overview (invoices paid and overdue, totals, MRR, payments
 * recorded in the CRM), read-only. fresh: true skips the CRM's few-minute Stripe cache. An older CRM
 * without the endpoint answers 404.
 */
async function billingOverview({ period = "12m", fresh = false } = {}) {
  const p = PERIODS.has(period) ? period : "12m";
  try {
    const { data } = await request("GET", `/desktop/billing/overview?period=${p}${fresh ? "&fresh=1" : ""}`);
    const s = loadSession();
    const env = environments().find((e) => e.baseUrl === s?.baseUrl);
    return { ...data, environment: env?.label ?? s?.baseUrl ?? null };
  } catch (e) {
    if (e.status === 404 || e.status === 405) throw new Error("This CRM can't show accounting in the desktop app yet (it needs the latest CRM update).");
    if (e.status === 503 || e.status === 502) throw new Error(e.body?.message ? `Stripe: ${e.body.message}` : e.message);
    throw e;
  }
}

/**
 * Report a finished automatic run to Orchard: POST /desktop/checkins with the body from
 * lib/autorun.js checkinPayload. Orchard uses these to tell when a job missed its run.
 */
async function checkin(body) {
  return request("POST", "/desktop/checkins", body);
}

/**
 * The jobs Orchard expects to check in, and whether each missed its run:
 * { jobs: [{ key, name, enabled, last_checkin_at, last_status, missed, expected_by }] }.
 * An older Orchard without the endpoint answers 404 (or 405): that is { jobs: [], unsupported: true }.
 */
async function heartbeats() {
  try {
    const data = await request("GET", "/desktop/heartbeats");
    return { jobs: Array.isArray(data?.jobs) ? data.jobs : Array.isArray(data?.data?.jobs) ? data.data.jobs : [] };
  } catch (e) {
    if (e.status === 404 || e.status === 405) return { jobs: [], unsupported: true };
    throw e;
  }
}

module.exports = { checkin, heartbeats, billingOverview, createContacts, status, isSignedIn, verify, login, logout, sync, contacts, contact, contactOptions, updateContact, dealHistory, editedContacts, pushChanges, environments };
