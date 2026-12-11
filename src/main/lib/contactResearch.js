// Pure rules for the Contacts research agent: which contacts need research, what a contact's deal
// history says about its type, the question put to Claude Code, and checking its answer before it
// is shown for review. No Electron, network or processes here.

/** The types the agent may suggest. */
const RESEARCH_TYPES = ["Referrer", "Seller", "Buyer"];

/** Fields the agent may change; anything else in an approval is refused. */
const RESEARCH_FIELDS = ["email", "phone", "contact_type"];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (v) => (v == null || typeof v === "object" ? "" : String(v).trim());
const norm = (v) => text(v).toLowerCase().replace(/\s+/g, " ");
const digits = (v) => text(v).replace(/\D/g, "");

/** The contact's company: the standard field, else the name its import source used. */
function companyOf(c) {
  const d = c?.details ?? {};
  return text(c?.company_name) || text(d.companyName) || text(d.company) || text(d.firm_name);
}

/** What contact `c` lacks: a usable email, a phone number ("N/A" counts as none). */
function missingInfo(c) {
  const phone = text(c?.phone);
  return { email: !EMAIL.test(text(c?.email)), phone: digits(phone).length < 7 };
}

/**
 * The contacts to research, in list order, at most `limit`. Contacts without a name or without
 * a company are skipped: there is nothing to search the web for; so are the ids in `skip` (ones a
 * person already edited in the CRM). With fixTypes every remaining contact's type is checked.
 * @returns {{ contact: object, needs: { email: boolean, phone: boolean, type: boolean } }[]}
 */
function researchCandidates(list, { fillMissing = true, fixTypes = true, limit = 10, skip = new Set() } = {}) {
  const out = [];
  for (const c of list) {
    if (out.length >= limit) break;
    if (!text(c?.contact_name) || !companyOf(c) || skip.has(c.id)) continue;
    const miss = missingInfo(c);
    const needs = {
      email: fillMissing && miss.email,
      phone: fillMissing && miss.phone,
      type: !!fixTypes,
    };
    if (needs.email || needs.phone || needs.type) out.push({ contact: c, needs });
  }
  return out;
}

const count = (h, k) => (Array.isArray(h?.[k]) ? h[k].length : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * The type a contact's deal history points to, when it points one way only:
 * the contact of a deal or opportunity is the Seller, one on a buyer target list a Buyer, one
 * who referred an opportunity a Referrer. Null when there is no history or it is mixed.
 */
function typeFromHistory(h) {
  const deals = count(h, "deal_contact");
  const opps = count(h, "opportunity_contact");
  const buyer = count(h, "target_buyer");
  const referred = count(h, "referrer");
  const found = [
    deals + opps && { type: "Seller", reason: `Deal history: the contact on ${[deals && plural(deals, "deal", "deals"), opps && plural(opps, "opportunity", "opportunities")].filter(Boolean).join(" and ")}.` },
    buyer && { type: "Buyer", reason: `Deal history: a target buyer on ${plural(buyer, "deal", "deals")}.` },
    referred && { type: "Referrer", reason: `Deal history: referred ${plural(referred, "opportunity", "opportunities")}.` },
  ].filter(Boolean);
  return found.length === 1 ? found[0] : null;
}

/** The deal history as lines for the prompt. */
function historyLines(h) {
  if (!h) return ["Deal history: not available from this CRM."];
  const name = (x) => [x.name, x.company && `(${x.company})`].filter(Boolean).join(" ");
  const lines = [
    ...(h.deal_contact ?? []).map((d) => `- Contact on deal ${name(d)}, status ${d.status ?? "?"}`),
    ...(h.opportunity_contact ?? []).map((o) => `- Contact on opportunity ${name(o)}, status ${o.status ?? "?"}`),
    ...(h.target_buyer ?? []).map((t) => `- Target buyer on deal ${t.name ?? t.deal_id}${t.buyer_status ? `, buyer status ${t.buyer_status}` : ""}`),
    ...(h.referrer ?? []).map((o) => `- Referred opportunity ${name(o)}, status ${o.status ?? "?"}`),
  ];
  return lines.length ? ["Deal history in the CRM:", ...lines] : ["Deal history: none in the CRM."];
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The contact's own notes worth reading for its type. */
function notesOf(c) {
  const d = c?.details ?? {};
  return ["overview", "call_outlines_notes", "notes", "about", "description"]
    .map((k) => text(d[k])).filter(Boolean).map((v) => clip(v, 1200));
}

const SYSTEM = [
  "You research one contact for the CRM of a sell-side M&A advisory firm (it helps owners sell their companies).",
  "Use web search to check facts. Never invent an email address or phone number: give one only when a source shows it.",
  "Prefer the person's own business email and direct phone; a company's general email or main line is acceptable when the person's is not published, and you must say so in the source note.",
  "Contact types: Seller = a business owner or company the firm represents or could represent in a sale.",
  "Buyer = an acquirer or investor: private equity, family office, search fund, strategic acquirer, investment firm.",
  "Referrer = someone who refers sellers to the firm: CPA, attorney, wealth or financial advisor, banker, business broker, consultant.",
  "Deal history from the CRM outweighs everything else; then the CRM notes; then what the company does.",
  "Answer with null for anything you could not establish.",
].join("\n");

/** The question for one contact. */
function researchPrompt(c, history, needs) {
  const tasks = [];
  if (needs.email) tasks.push("Find this person's business email address.");
  if (needs.phone) tasks.push("Find this person's business phone number.");
  if (needs.type) tasks.push(`Decide the contact type: one of ${RESEARCH_TYPES.join(", ")}, with a one-sentence reason.`);
  const tags = Array.isArray(c?.tags) && c.tags.length ? c.tags.join(", ") : "";
  const notes = notesOf(c);
  return [
    "Contact:",
    `- Name: ${text(c?.contact_name) || "(unknown)"}`,
    `- Company: ${companyOf(c) || "(unknown)"}`,
    text(c?.company_position) && `- Position: ${text(c.company_position)}`,
    `- Email in the CRM: ${text(c?.email) || "(none)"}`,
    `- Phone in the CRM: ${text(c?.phone) || "(none)"}`,
    `- Current type: ${text(c?.contact_type) || "(none)"}`,
    tags && `- Tags: ${tags}`,
    ...(notes.length ? ["CRM notes:", ...notes.map((n) => `- ${n}`)] : []),
    ...historyLines(history),
    "",
    "Tasks:",
    ...tasks.map((t) => `- ${t}`),
  ].filter(Boolean).join("\n");
}

/** The answer Claude Code must give (passed as --json-schema). */
const RESULT_SCHEMA = {
  type: "object",
  properties: {
    email: { type: ["string", "null"] },
    email_source: { type: ["string", "null"], description: "URL or short note on where the email was found" },
    phone: { type: ["string", "null"] },
    phone_source: { type: ["string", "null"] },
    contact_type: { type: ["string", "null"], enum: [...RESEARCH_TYPES, null] },
    type_reason: { type: ["string", "null"] },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: ["email", "phone", "contact_type", "confidence"],
  additionalProperties: false,
};

/**
 * The suggestions worth reviewing from one answer: only fields that were asked for, valid, and
 * different from what the CRM has. `ruleType` is the type from deal history, used when Claude
 * Code wasn't asked (or gave none).
 * @returns {{ field: string, current: string, suggested: string, reason: string, source: string }[]}
 */
function suggestionsFrom(c, needs, result, ruleType = null) {
  const out = [];
  const r = result ?? {};
  const email = text(r.email).toLowerCase();
  if (needs.email && EMAIL.test(email) && email !== norm(c?.email)) {
    out.push({ field: "email", current: text(c?.email), suggested: email, reason: "", source: text(r.email_source) });
  }
  const phone = text(r.phone);
  if (needs.phone && digits(phone).length >= 7 && digits(phone) !== digits(c?.phone)) {
    out.push({ field: "phone", current: text(c?.phone), suggested: phone, reason: "", source: text(r.phone_source) });
  }
  if (needs.type) {
    const type = RESEARCH_TYPES.includes(r.contact_type) ? r.contact_type : ruleType?.type ?? null;
    const reason = RESEARCH_TYPES.includes(r.contact_type) ? text(r.type_reason) : ruleType?.reason ?? "";
    if (type && type !== text(c?.contact_type)) {
      out.push({ field: "contact_type", current: text(c?.contact_type), suggested: type, reason, source: "" });
    }
  }
  return out;
}

/**
 * Claude Code's `--output-format json` reply: the last JSON line of stdout.
 * @returns {{ ok: true, value: object } | { ok: false, fatal: boolean, error: string }}
 */
function parseClaudeReply(stdout, stderr, code) {
  let res = null;
  try { res = JSON.parse(String(stdout).trim().split("\n").pop() ?? ""); } catch { /* not JSON */ }
  const signIn = "Claude Code is not signed in. Run `claude` in a terminal once and log in.";
  if (!res) {
    const msg = String(stderr || stdout).trim().slice(0, 400);
    if (/log ?in|not logged|authenticat|oauth/i.test(msg)) return { ok: false, fatal: true, error: signIn };
    return { ok: false, fatal: false, error: `Claude Code exited with code ${code}: ${msg || "no output"}` };
  }
  if (res.is_error) {
    const msg = text(res.result ?? res.subtype ?? "unknown error").slice(0, 300);
    if (res.api_error_status === 401 || res.api_error_status === 403 || /log ?in|authenticat/i.test(msg)) {
      return { ok: false, fatal: true, error: `${signIn} (${msg})` };
    }
    if (res.api_error_status === 429 || /usage limit|limit reached|rate.?limit/i.test(msg)) {
      return { ok: false, fatal: true, error: `Your Claude plan's usage limit was reached: ${msg}` };
    }
    return { ok: false, fatal: false, error: `Claude Code: ${msg}` };
  }
  if (!res.structured_output || typeof res.structured_output !== "object") {
    return { ok: false, fatal: false, error: "Claude Code's answer was not in the expected format." };
  }
  return { ok: true, value: res.structured_output };
}

/**
 * Whether contact `b` (in another CRM environment) is the same person as `a`: the same valid
 * email, or the same name and company.
 */
function sameContact(a, b) {
  if (!a || !b) return false;
  if (EMAIL.test(text(a.email)) && norm(a.email) === norm(b.email)) return true;
  return !!norm(a.contact_name) && norm(a.contact_name) === norm(b.contact_name) && norm(companyOf(a)) === norm(companyOf(b));
}

/** An approval from the page, kept to the fields the agent may change. Throws on anything else. */
function cleanApproval(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields ?? {})) {
    if (!RESEARCH_FIELDS.includes(k)) throw new Error(`The research agent can't change "${k}".`);
    const value = text(v);
    if (!value) continue;
    if (k === "email" && !EMAIL.test(value)) throw new Error(`"${value}" is not an email address.`);
    if (k === "contact_type" && !RESEARCH_TYPES.includes(value)) throw new Error(`"${value}" is not Referrer, Seller or Buyer.`);
    out[k] = value;
  }
  return out;
}

module.exports = {
  RESEARCH_TYPES, RESEARCH_FIELDS, RESULT_SCHEMA, SYSTEM, companyOf, missingInfo, researchCandidates,
  typeFromHistory, historyLines, researchPrompt, suggestionsFrom, parseClaudeReply, sameContact, cleanApproval,
};
