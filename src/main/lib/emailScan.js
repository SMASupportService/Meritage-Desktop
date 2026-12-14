// Pure rules for the Email page, which scans the inbox of the Google account connected to the
// user's Claude (the claude.ai Gmail connector) for private equity outreach: the Gmail search,
// what Claude Code is told and may do, checking its answers, and the CSV. No processes here.

/**
 * What the Gmail search looks for; any one makes a thread worth reading (Claude then decides).
 * Phrases are matched exactly; single words (deal shorthand) match as words. Both kinds of
 * outreach: investors wanting to buy or back a company, and advisors marketing a deal.
 */
const SEARCH_TERMS = [
  // Investors
  "private equity", "PE firm", "PE fund", "portfolio company", "platform company", "platform investment",
  "add-on", "add-on acquisition", "recapitalization", "recap", "majority investment", "minority investment",
  "growth equity", "family office", "search fund", "independent sponsor", "investment firm", "capital partner",
  "acquire your company", "acquire your business", "acquiring your", "interested in acquiring",
  "sell your business", "sell your company", "selling your business", "ownership transition", "succession plan",
  "lower middle market", "buy-and-build", "deal flow",
  // Deals being marketed (sell-side advisors, bankers, brokers)
  "exclusive advisor", "sell-side", "buy-side", "investment banker", "business broker",
  "acquisition opportunity", "investment opportunity", "confidential information memorandum", "CIM", "teaser",
  "indication of interest", "IOI", "IOIs", "letter of intent", "LOI", "EBITDA",
];

/**
 * The terms in groups searched separately: with much more than a dozen ORs, Gmail's search stops
 * matching them as written and returns most of the mailbox.
 */
const GROUP_SIZE = 12;
const TERM_GROUPS = Array.from({ length: Math.ceil(SEARCH_TERMS.length / GROUP_SIZE) }, (_, i) => SEARCH_TERMS.slice(i * GROUP_SIZE, (i + 1) * GROUP_SIZE));

/** Phrases quoted (exact match); single words bare, so Gmail matches them as words. */
const gmailQuery = (terms = SEARCH_TERMS) => terms.map((t) => (/[\s-]/.test(t) ? `"${t}"` : t)).join(" OR ");
/** The inbox, limited to threads with one of the terms, optionally within days ("2026/12/11"). */
const inboxQuery = ({ after = "", before = "", terms = SEARCH_TERMS } = {}) =>
  `in:inbox (${gmailQuery(terms)})${after ? ` after:${after}` : ""}${before ? ` before:${before}` : ""}`;

/** The only connector tools Claude Code may use: search and read. Nothing that sends, labels or deletes. */
const GMAIL_READ_TOOLS = ["mcp__claude_ai_Gmail__search_threads", "mcp__claude_ai_Gmail__get_thread"];

/** Threads read per Claude Code run. */
const PAGE_SIZE = 20;
/** The search tool's largest page: a search that fills it is split by date. */
const MAX_SEARCH = 50;
/** Searches per listing run of Claude Code. */
const SEARCHES_PER_RUN = 12;
/** Searches start from here (before Gmail). */
const FIRST_DAY = new Date(2004, 0, 1).getTime();

/**
 * The claude.ai Gmail connector's state from `claude mcp list`:
 * "connected", "needs-auth", "failed" or "missing" (not added to the user's Claude).
 */
function connectorState(mcpList) {
  const line = String(mcpList ?? "").split(/\r?\n/).find((l) => /^\s*claude\.ai Gmail:/i.test(l));
  if (!line) return "missing";
  if (/needs auth/i.test(line)) return "needs-auth";
  if (/✔|\bconnected\b/i.test(line) && !/not connected|disconnected/i.test(line)) return "connected";
  return "failed";
}

const SYSTEM = [
  "You find private equity outreach in the user's Gmail inbox, for an M&A advisory firm. Two kinds count:",
  "1. Investor outreach: a private equity firm, family office, search fund, independent sponsor, growth investor or",
  "   other investor (or someone writing for one) asking to invest in, partner with or buy a company, or asking for deal flow.",
  "2. Deal outreach: a sell-side advisor, investment banker or business broker presenting a company for sale or",
  "   investment (a teaser, CIM, NDA, IOI or LOI process, financial highlights, \"fits your thesis\"), or a buy-side",
  "   advisor looking for targets.",
  "Judge by what the message asks for, even when it is short, templated or has placeholders. Newsletters, market",
  "reports, deal-announcement blasts, conference invitations, the mailbox's own domain, and service vendors are not",
  "outreach, even when they mention private equity.",
  "Use only the Gmail search and read tools you were given, only to read. Copy ids exactly as the tools return them.",
].join("\n");

// The scan has two steps, because the connector's search returns no page tokens and no dates:
// 1. List: one search per term group over the whole inbox (ids only). A search that fills a page
//    is split into two date halves and searched again, until each fits. No mail is read.
// 2. Read: Claude Code opens 20 known threads at a time and says which are outreach.

const DAY = 86_400_000;
/** Midnight (local) of a time, plus n days. */
const dayStart = (ms, n = 0) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime(); };
/** Gmail's day format for after:/before: ("2026/12/11"), in local time. */
function gmailDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

/** One search: a term group within days [from, to). */
function makeSearch(group, fromMs, toMs) {
  const from = dayStart(fromMs), to = dayStart(toMs);
  const after = gmailDay(from), before = gmailDay(to);
  return { group, from, to, after, before, key: `${group + 1}:${after}-${before}`, query: inboxQuery({ after, before, terms: TERM_GROUPS[group] }) };
}
/** The first searches: every term group, the whole inbox up to `toMs` (tomorrow, so today counts). */
const firstSearches = (toMs) => TERM_GROUPS.map((_, g) => makeSearch(g, FIRST_DAY, toMs));
/** A full search's two date halves (newest first), or null for a single day (it can't be split). */
function splitSearch(q) {
  const days = Math.round((q.to - q.from) / DAY);
  if (days <= 1) return null;
  const mid = dayStart(q.from, Math.floor(days / 2));
  return [makeSearch(q.group, mid, q.to), makeSearch(q.group, q.from, mid)];
}

/** Step 1: list the thread ids for some searches. */
function listPrompt(searches) {
  return [
    `For each search below, call ${GMAIL_READ_TOOLS[0]} once with that query, pageSize ${MAX_SEARCH} and view THREAD_VIEW_IDS_ONLY.`,
    "Copy every returned thread id exactly. Do not read any mail.",
    ...searches.map((q) => `- key ${q.key}: ${q.query}`),
    "Answer every search in the same order, with its key and ids ([] when it returned none, {}).",
  ].join("\n");
}

const LIST_SCHEMA = {
  type: "object",
  properties: {
    searches: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, ids: { type: "array", items: { type: "string" } } },
        required: ["key", "ids"],
        additionalProperties: false,
      },
    },
  },
  required: ["searches"],
  additionalProperties: false,
};

const THREAD_ID = /^[0-9a-f]{12,20}$/i;

/**
 * One list answer: the ids found (bad ids dropped), the searches that filled a page and must be
 * split (a single day that fills one is kept and noted in `fullDays`), and the searches missing
 * from the answer.
 */
function cleanList(answer, searches) {
  const a = answer && typeof answer === "object" ? answer : {};
  const byKey = new Map((Array.isArray(a.searches) ? a.searches : []).map((q) => [text(q?.key), q]));
  const ids = new Set();
  const split = [];
  const fullDays = [];
  const missing = [];
  for (const q of searches) {
    const got = byKey.get(q.key);
    if (!got || !Array.isArray(got.ids)) { missing.push(q); continue; }
    for (const id of got.ids.map(text)) if (THREAD_ID.test(id)) ids.add(id);
    if (got.ids.length >= MAX_SEARCH) {
      const halves = splitSearch(q);
      if (halves) split.push(...halves);
      else fullDays.push(q.after);
    }
  }
  return { ids: [...ids], split, fullDays, missing };
}

/** Step 2: read these threads and say which are outreach. */
function readPrompt(ids) {
  return [
    `Call ${GMAIL_READ_TOOLS[1]} with messageFormat PLAIN_TEXT on each of these thread ids, and answer for every one,`,
    "including those that are not outreach (match \"no\"):",
    ids.join(", "),
    "date: the first message's date as ISO 8601. fromName / fromEmail: its sender. firm: the investor's or advisor's firm if stated.",
    "reason: one short sentence on why it is or isn't outreach. summary: one or two sentences on what the sender wants.",
    "phone: the sender's phone number as written in their signature, or null; never guess one.",
    "contactType, for the firm's CRM: Buyer for an investor (private equity, family office, search fund, independent",
    "sponsor, investment firm) or a buy-side advisor; Referrer for a sell-side advisor, investment banker or business",
    "broker presenting a deal; Seller for a business owner offering their own company; null when unclear.",
    "account: the mailbox's own address (the recipient common to these threads), or null if unclear.",
  ].join("\n");
}

const nullable = (type) => ({ type: [type, "null"] });

/** The answer Claude Code must give for one batch it reads (passed as --json-schema). */
const BATCH_SCHEMA = {
  type: "object",
  properties: {
    account: nullable("string"),
    threads: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          date: nullable("string"),
          fromName: nullable("string"),
          fromEmail: nullable("string"),
          firm: nullable("string"),
          subject: nullable("string"),
          match: { type: "string", enum: ["likely", "possible", "no"] },
          reason: { type: "string" },
          summary: nullable("string"),
          phone: nullable("string"),
          contactType: { type: ["string", "null"], enum: ["Buyer", "Referrer", "Seller", null] },
        },
        required: ["id", "date", "fromName", "fromEmail", "firm", "subject", "match", "reason", "summary", "phone", "contactType"],
        additionalProperties: false,
      },
    },
  },
  required: ["account", "threads"],
  additionalProperties: false,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The contact types the scan may suggest (the CRM also has Client and Affiliate). */
const CRM_TYPES = ["Buyer", "Referrer", "Seller"];
const text = (v) => (v == null ? "" : String(v).trim());
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "zoho.com"]);

/** "abc-capital-partners.com" -> "Abc Capital Partners"; "" for free mail. */
function firmFromDomain(address) {
  const domain = text(address).toLowerCase().split("@")[1] ?? "";
  if (!domain || FREE_MAIL.has(domain)) return "";
  const parts = domain.split(".");
  const name = (parts.length > 2 && /^(mail|email|e|go|info|hello|team)$/.test(parts[0]) ? parts[1] : parts[0]) ?? "";
  return name.split(/[-_]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** The thread in Gmail, in the right account when it is known. */
function gmailLink(threadId, account) {
  const id = encodeURIComponent(text(threadId));
  return EMAIL.test(text(account))
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(text(account))}#all/${id}`
    : `https://mail.google.com/mail/#all/${id}`;
}

/** "Jo Lee <jo@x.com>" -> { name, email } (the search returns senders this way). */
function parseSender(value) {
  const v = text(value);
  const m = v.match(/^"?([^"<]*?)"?\s*<([^>]+)>$/);
  return m ? { name: m[1].trim(), email: m[2].trim().toLowerCase() } : { name: "", email: v.toLowerCase() };
}

/** A Gmail id's time (ms): its high bits are when the thread's first message arrived. */
function idTime(id) {
  try { return /^[0-9a-f]{12,16}$/i.test(id) ? Number(BigInt(`0x${id}`) >> 20n) : null; } catch { return null; }
}

/**
 * The rows worth keeping from one batch's answer: likely and possible outreach, threads not seen
 * before (`seen` is updated), with tidy fields and a Gmail link; `fresh` counts the new threads.
 * The date falls back to the time in the thread's id.
 */
function cleanBatch(answer, seen = new Set(), knownAccount = null) {
  const a = answer && typeof answer === "object" ? answer : {};
  const account = EMAIL.test(text(a.account)) ? text(a.account).toLowerCase() : knownAccount;
  const rows = [];
  let fresh = 0;
  for (const t of Array.isArray(a.threads) ? a.threads : []) {
    const id = text(t?.id);
    if (!/^[\w-]{6,64}$/.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    fresh++;
    if (t.match !== "likely" && t.match !== "possible") continue;
    let fromEmail = text(t.fromEmail).toLowerCase();
    let fromName = text(t.fromName);
    if (!EMAIL.test(fromEmail)) {
      const parsed = parseSender(t.fromEmail);
      fromEmail = parsed.email;
      fromName ||= parsed.name;
    }
    const ms = text(t.date) && !Number.isNaN(Date.parse(t.date)) ? Date.parse(t.date) : idTime(id);
    const date = ms != null ? new Date(ms).toISOString() : null;
    rows.push({
      uid: id, date, fromName, fromEmail,
      firm: text(t.firm) || firmFromDomain(fromEmail),
      subject: text(t.subject),
      level: t.match,
      reasons: text(t.reason) ? [text(t.reason)] : [],
      snippet: text(t.summary),
      link: gmailLink(id, account),
      phone: text(t.phone).replace(/\D/g, "").length >= 7 ? text(t.phone) : "",
      contactType: CRM_TYPES.includes(t.contactType) ? t.contactType : "",
    });
  }
  return { rows, account, fresh };
}


const CSV_COLUMNS = [
  ["date", "Date"], ["level", "Match"], ["fromName", "From"], ["fromEmail", "Email"],
  ["firm", "Firm"], ["phone", "Phone"], ["contactType", "Contact type"], ["subject", "Subject"], ["reasons", "Why"], ["snippet", "Summary"], ["link", "Gmail link"],
];

/** The results as CSV (quotes doubled; a cell starting = + - @ gets a ' so spreadsheets don't run it). */
function csvCell(v) {
  let s = Array.isArray(v) ? v.join("; ") : v == null ? "" : String(v);
  // A phone number like +1 555 201 3344 is safe as it is.
  if (/^[=+\-@]/.test(s) && !/^\+[\d\s().-]+$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function resultsCsv(rows) {
  return [CSV_COLUMNS.map(([, h]) => h).join(","), ...rows.map((r) => CSV_COLUMNS.map(([k]) => csvCell(r[k])).join(","))].join("\r\n") + "\r\n";
}

// ---------- Contacts for the CRM ----------

/** "jo.lee@x.com" -> "Jo Lee": a name from the address when the sender gave none. */
function nameFromEmail(address) {
  const local = text(address).split("@")[0] ?? "";
  if (!local || /^(info|hello|contact|team|deals|admin|office|sales|mail|noreply|no-reply)$/i.test(local)) return "";
  const words = local.split(/[._-]+/).filter((w) => /^[a-z]{2,}$/i.test(w));
  return words.length >= 2 ? words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ") : "";
}

/**
 * One CRM contact per sender of the outreach found (newest thread first, so its details win;
 * a phone or type missing there is taken from an older thread), in the CRM's field names, with
 * what the CRM already has: `inCrm` is the downloaded contact with the same email, if any.
 * status: "in-crm" | "new" | "incomplete" (the CRM needs a name).
 */
function crmContacts(rows, crmList = []) {
  const byEmail = new Map();
  for (const c of crmList) {
    const e = text(c?.email).toLowerCase();
    if (EMAIL.test(e) && !byEmail.has(e)) byEmail.set(e, c);
  }
  const out = new Map();
  const sorted = [...rows].sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));
  for (const r of sorted) {
    const email = text(r.fromEmail).toLowerCase();
    if (!EMAIL.test(email)) continue;
    const had = out.get(email);
    if (had) {
      had.threads.push(r.uid);
      had.phone ||= text(r.phone);
      had.contact_type ||= text(r.contactType);
      had.company_name ||= text(r.firm);
      continue;
    }
    out.set(email, {
      contact_name: text(r.fromName) || nameFromEmail(email),
      email,
      phone: text(r.phone),
      company_name: text(r.firm),
      contact_type: text(r.contactType),
      threads: [r.uid],
      lastDate: r.date ?? null,
      subject: text(r.subject),
    });
  }
  return [...out.values()].map((c) => {
    const found = byEmail.get(c.email);
    return {
      ...c,
      inCrm: found ? { id: found.id, name: text(found.contact_name), type: text(found.contact_type) } : null,
      status: found ? "in-crm" : c.contact_name ? "new" : "incomplete",
    };
  });
}

const CRM_COLUMNS = ["contact_name", "email", "phone", "company_name", "contact_type"];

/** The contacts as CSV with the CRM's field names as headers. */
function crmContactsCsv(contacts) {
  return [CRM_COLUMNS.join(","), ...contacts.map((c) => CRM_COLUMNS.map((k) => csvCell(c[k])).join(","))].join("\r\n") + "\r\n";
}

module.exports = {
  SEARCH_TERMS, TERM_GROUPS, GMAIL_READ_TOOLS, PAGE_SIZE, MAX_SEARCH, SEARCHES_PER_RUN, LIST_SCHEMA, BATCH_SCHEMA, SYSTEM,
  gmailQuery, inboxQuery, connectorState, gmailDay, dayStart, makeSearch, firstSearches, splitSearch, listPrompt, cleanList,
  readPrompt, firmFromDomain, gmailLink, parseSender, idTime, cleanBatch, resultsCsv,
  CRM_TYPES, nameFromEmail, crmContacts, crmContactsCsv,
};
