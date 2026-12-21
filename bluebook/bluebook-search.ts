#!/usr/bin/env node
/**
 * Blue Book (thebluebook.com) company search -> PostgreSQL (database "bluebook").
 *
 * Trades and location are parameters. Each accepts codes or name keywords (case-insensitive),
 * comma-separated or repeated.
 *
 * Examples:
 *   npx tsx bluebook-search.ts --location california --trades engineering
 *   npx tsx bluebook-search.ts --location "san diego" --trades surveyors,1750 --details
 *   npx tsx bluebook-search.ts --location 9,33 --trades 4240 --max-pages 1
 *   npx tsx bluebook-search.ts --location texas --trades "general engineering"
 *   npx tsx bluebook-search.ts --list
 *
 * Requires Node 18+ (built-in fetch), `npm i cheerio pg`, and a Postgres database
 * (default postgres://postgres@localhost:5432/bluebook; override with --db or DATABASE_URL).
 * Tables are created automatically; companies already in the database are skipped, not updated.
 * Be polite (default 2s between requests) and check The Blue Book's terms of use before large pulls.
 */
import * as cheerio from "cheerio";
import pg from "pg";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const BASE = "https://www.thebluebook.com";

// Blue Book region codes (confirmed from the live site).
export const REGIONS: Record<number, string> = {
  1: "New York - NYC, Long Island, Hudson Valley, Capital District",
  2: "Washington D.C., Maryland, & Northern Virginia",
  3: "California - Los Angeles, Santa Barbara, Ventura",
  4: "Florida South - West Palm Beach, Miami, Naples",
  5: "Pennsylvania East - Philadelphia, & Delaware",
  6: "Massachusetts East, Rhode Island, & New Hampshire South",
  7: "California - Orange, Riverside, San Bernardino",
  8: "Illinois - Chicago, & Indiana North/West - Hammond",
  9: "California North - San Francisco, Oakland, San Jose",
  10: "New Jersey North - Newark, Jersey City",
  11: "Georgia North, Central, & South",
  12: "Texas East - Dallas, Fort Worth",
  13: "Texas Gulf - Houston",
  14: "Ohio North - Cleveland",
  15: "Ohio South - Cincinnati, Columbus, Dayton, & Northern Kentucky",
  16: "Florida North & Central - Tampa, Orlando, Jacksonville",
  17: "Connecticut & Massachusetts West - Springfield, Pittsfield",
  18: "Texas Central - San Antonio, Austin",
  19: "Michigan & Ohio - Toledo",
  20: "Virginia South & Central - Roanoke, Norfolk, Richmond",
  21: "Arizona",
  22: "Washington West - Seattle, Tacoma, Olympia",
  23: "New Jersey South & Central - Trenton, Atlantic City",
  24: "Minnesota - Minneapolis/St. Paul, & Wisconsin - Eau Claire, La Crosse",
  25: "Missouri - St. Louis, & Illinois South/Central - Peoria, Springfield",
  26: "Pennsylvania West - Pittsburgh, & West Virginia - Wheeling",
  27: "Colorado & Wyoming - Cheyenne, Laramie",
  28: "Missouri - Kansas City",
  29: "North Carolina - Charlotte, Greensboro, Raleigh & South Carolina - Greenville",
  30: "Wisconsin - Milwaukee, Madison, Green Bay",
  31: "Indiana & Kentucky",
  32: "Louisiana",
  33: "California Central Valley - Sacramento, Fresno, Bakersfield",
  34: "Nevada",
  35: "Oregon - Portland, & Washington - Vancouver",
  36: "California South - San Diego, Imperial",
  37: "Coastal Carolinas - Wilmington, Myrtle Beach, Charleston, & Georgia - Savannah",
  38: "Tennessee - Nashville, Chattanooga, Knoxville",
  39: "Utah",
  40: "New York - Buffalo, Syracuse",
  41: "Maine, Vermont, & New Hampshire North",
  43: "Alabama",
  44: "Mississippi",
  45: "Arkansas & Tennessee - Memphis",
};

// Blue Book classification (trade) codes.
export const TRADES: Record<number, string> = {
  1750: "Engineers--Consulting (Field Engineering)",
  4663: "Design Build--Architects & Engineers",
  4665: "Design Build--Civil, General Engineering",
  8178: "General Engineering Contractors",
  4240: "Surveyors",
  429: "Building Inspection & Commissioning",
  4380: "Testing Laboratories",
  3984: "Special Inspections",
  8616: "Electrical Testing Service",
  1755: "Safety Consultants--Training/Inspections",
  1753: "Air Monitoring & Testing",
  1759: "Water Testing Consultants",
  2476: "Infrared Inspection Service",
  4230: "Surveying Instruments & Equipment",
  4050: "Steel Buildings--Pre-Engineered",
};

// Shortcut groups usable as a --trades value.
export const TRADE_GROUPS: Record<string, number[]> = {
  engineering: [1750, 4663, 4665, 8178, 4240, 429, 4380, 3984, 8616, 1755, 1753, 1759, 2476],
};

// Every US state (and DC) -> the Blue Book regions that cover it. Use the name or the
// two-letter code as a --location value. States with [] have no Blue Book region of their own.
export const STATES: Record<string, { name: string; regions: number[] }> = {
  al: { name: "Alabama", regions: [43] },
  ak: { name: "Alaska", regions: [] },
  az: { name: "Arizona", regions: [21] },
  ar: { name: "Arkansas", regions: [45] },
  ca: { name: "California", regions: [3, 7, 9, 33, 36] },
  co: { name: "Colorado", regions: [27] },
  ct: { name: "Connecticut", regions: [17] },
  de: { name: "Delaware", regions: [5] },
  dc: { name: "District of Columbia", regions: [2] },
  fl: { name: "Florida", regions: [4, 16] },
  ga: { name: "Georgia", regions: [11, 37] },
  hi: { name: "Hawaii", regions: [] },
  id: { name: "Idaho", regions: [] },
  il: { name: "Illinois", regions: [8, 25] },
  in: { name: "Indiana", regions: [8, 31] },
  ia: { name: "Iowa", regions: [] },
  ks: { name: "Kansas", regions: [28] },
  ky: { name: "Kentucky", regions: [15, 31] },
  la: { name: "Louisiana", regions: [32] },
  me: { name: "Maine", regions: [41] },
  md: { name: "Maryland", regions: [2] },
  ma: { name: "Massachusetts", regions: [6, 17] },
  mi: { name: "Michigan", regions: [19] },
  mn: { name: "Minnesota", regions: [24] },
  ms: { name: "Mississippi", regions: [44] },
  mo: { name: "Missouri", regions: [25, 28] },
  mt: { name: "Montana", regions: [] },
  ne: { name: "Nebraska", regions: [] },
  nv: { name: "Nevada", regions: [34] },
  nh: { name: "New Hampshire", regions: [6, 41] },
  nj: { name: "New Jersey", regions: [10, 23] },
  nm: { name: "New Mexico", regions: [] },
  ny: { name: "New York", regions: [1, 40] },
  nc: { name: "North Carolina", regions: [29, 37] },
  nd: { name: "North Dakota", regions: [] },
  oh: { name: "Ohio", regions: [14, 15, 19] },
  ok: { name: "Oklahoma", regions: [] },
  or: { name: "Oregon", regions: [35] },
  pa: { name: "Pennsylvania", regions: [5, 26] },
  ri: { name: "Rhode Island", regions: [6] },
  sc: { name: "South Carolina", regions: [29, 37] },
  sd: { name: "South Dakota", regions: [] },
  tn: { name: "Tennessee", regions: [38, 45] },
  tx: { name: "Texas", regions: [12, 13, 18] },
  ut: { name: "Utah", regions: [39] },
  vt: { name: "Vermont", regions: [41] },
  va: { name: "Virginia", regions: [2, 20] },
  wa: { name: "Washington", regions: [22, 35] },
  wv: { name: "West Virginia", regions: [26] },
  wi: { name: "Wisconsin", regions: [24, 30] },
  wy: { name: "Wyoming", regions: [27] },
};

// US Census regions and divisions, as lists of state codes.
export const US_AREAS: Record<string, string[]> = {
  "new england": ["ct", "me", "ma", "nh", "ri", "vt"],
  "mid atlantic": ["nj", "ny", "pa"],
  northeast: ["ct", "me", "ma", "nh", "ri", "vt", "nj", "ny", "pa"],
  "east north central": ["il", "in", "mi", "oh", "wi"],
  "west north central": ["ia", "ks", "mn", "mo", "ne", "nd", "sd"],
  midwest: ["il", "in", "mi", "oh", "wi", "ia", "ks", "mn", "mo", "ne", "nd", "sd"],
  "south atlantic": ["de", "dc", "fl", "ga", "md", "nc", "sc", "va", "wv"],
  "east south central": ["al", "ky", "ms", "tn"],
  "west south central": ["ar", "la", "ok", "tx"],
  south: ["de", "dc", "fl", "ga", "md", "nc", "sc", "va", "wv", "al", "ky", "ms", "tn", "ar", "la", "ok", "tx"],
  southeast: ["al", "fl", "ga", "ky", "ms", "nc", "sc", "tn", "va", "wv"],
  southwest: ["az", "nm", "ok", "tx"],
  mountain: ["az", "co", "id", "mt", "nv", "nm", "ut", "wy"],
  pacific: ["ak", "ca", "hi", "or", "wa"],
  west: ["az", "co", "id", "mt", "nv", "nm", "ut", "wy", "ak", "ca", "hi", "or", "wa"],
  "west coast": ["ca", "or", "wa"],
  "east coast": ["me", "nh", "ma", "ri", "ct", "ny", "nj", "pa", "de", "md", "dc", "va", "nc", "sc", "ga", "fl"],
  "gulf coast": ["tx", "la", "ms", "al", "fl"],
};

const regionsOf = (states: string[]) => [...new Set(states.flatMap((s) => STATES[s].regions))].sort((a, b) => a - b);

// Shortcut groups usable as a --location value: every state (name and code), every US area,
// "usa" for the whole country, and a few metro splits.
export const LOCATION_GROUPS: Record<string, number[]> = {
  ...Object.fromEntries(
    Object.entries(STATES).flatMap(([code, s]) => [
      [code, s.regions],
      [s.name.toLowerCase(), s.regions],
    ]),
  ),
  ...Object.fromEntries(Object.entries(US_AREAS).map(([area, states]) => [area, regionsOf(states)])),
  usa: regionsOf(Object.keys(STATES)),
  us: regionsOf(Object.keys(STATES)),
  "united states": regionsOf(Object.keys(STATES)),
  socal: [3, 7, 36],
  norcal: [9, 33],
  nyc: [1],
  "dc metro": [2],
  "bay area": [9],
};

export interface Company {
  proviewId: string;
  company: string;
  profileUrl: string;
  contactUrl: string;
}
interface Listing {
  trade: number;
  tradeName: string;
  region: number;
  regionName: string;
}
/** A trade from a company's profile ("What We Do"), with the services listed under it. */
export interface Trade {
  code: number | null; // null when the profile doesn't give the trade's code
  name: string;
  services: string[];
}
interface Row extends Company {
  listings: Map<string, Listing>; // keyed by "trade:region"
  cityStateZip?: string;
  phone?: string;
  website?: string;
  trades?: Trade[]; // set when the profile page was fetched (--details)
}

/** Resolve codes / keywords / group names against a code->name table. */
export function resolve(
  inputs: string[],
  table: Record<number, string>,
  groups: Record<string, number[]>,
  kind: string,
): number[] {
  const out = new Set<number>();
  for (const raw of inputs.flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean)) {
    const key = raw.toLowerCase();
    if (/^\d+$/.test(key)) {
      out.add(Number(key)); // any numeric code is allowed, even if not in our table
      continue;
    }
    if (key === "all") {
      Object.keys(table).forEach((c) => out.add(Number(c)));
      continue;
    }
    if (groups[key]) {
      if (!groups[key].length) throw new Error(`The Blue Book has no ${kind} region covering "${raw}".`);
      groups[key].forEach((c) => out.add(c));
      continue;
    }
    // Match on words, ignoring punctuation: "engineers consulting" matches "Engineers--Consulting".
    const words = key.split(/[^a-z0-9]+/).filter(Boolean);
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ");
    const matches = Object.entries(table).filter(([, name]) => words.every((w) => norm(name).includes(w)));
    if (!matches.length) throw new Error(`No ${kind} matches "${raw}". Use --list to see options.`);
    matches.forEach(([c]) => out.add(Number(c)));
  }
  return [...out];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(
    private delayMs: number,
    private retries = 3,
    private timeoutMs = 30_000,
    private userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  ) {}
  async get(url: string): Promise<string | null> {
    return (await this.getPage(url))?.html ?? null;
  }
  /** Fetch a page; also returns the final URL after redirects (for resolving relative links). */
  async getPage(url: string): Promise<{ html: string; url: string } | null> {
    for (let attempt = 1; attempt <= this.retries; attempt++) {
      await sleep(this.delayMs);
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent": this.userAgent,
            "Accept-Language": "en-US,en;q=0.9",
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.ok) return { html: await res.text(), url: res.url || url };
        if ((res.status === 429 || res.status === 503) && attempt < this.retries) {
          console.error(`  ! ${res.status} rate limited, waiting ${15 * attempt}s`);
          await sleep(15_000 * attempt);
          continue;
        }
        console.error(`  ! HTTP ${res.status} for ${url}`);
        return null;
      } catch (e) {
        // fetch() hides the real network error (DNS, TLS, refused) in `cause`.
        const err = e as Error & { cause?: { code?: string; message?: string } };
        const why = err.cause?.code ?? err.cause?.message ?? err.message;
        console.error(`  ! ${why} (attempt ${attempt})`);
        if (attempt < this.retries) await sleep(5_000 * attempt);
      }
    }
    return null;
  }
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}/g;
// Addresses that are placeholders or belong to site builders / trackers, not the company.
const JUNK_EMAIL =
  /\.(png|jpe?g|gif|svg|webp|css|js)$|@(example|domain|email|yourdomain|sentry|[a-z0-9.-]*wixpress|[a-z0-9.-]*sentry\.io)\.|^(name|user|your|you|email|john|jane)(\.?doe)?@/i;

/** Decode a Cloudflare-obfuscated email (data-cfemail / #hex). */
function decodeCfEmail(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

/** Emails on a page, plus same-site links that look like contact/about pages. */
export function parseEmails(html: string, pageUrl: string): { emails: string[]; contactLinks: string[] } {
  const $ = cheerio.load(html);
  const found = new Set<string>();
  const add = (s: string) => {
    for (const m of s.match(EMAIL_RE) ?? []) {
      const e = m.toLowerCase().replace(/^[._-]+|[._-]+$/g, "");
      if (!JUNK_EMAIL.test(e)) found.add(e);
    }
  };
  $("a[href^='mailto:' i]").each((_, a) => add(decodeURIComponent($(a).attr("href")!.slice(7).split("?")[0])));
  $("[data-cfemail]").each((_, el) => add(decodeCfEmail($(el).attr("data-cfemail")!)));
  $("a[href*='/cdn-cgi/l/email-protection#']").each((_, a) => add(decodeCfEmail($(a).attr("href")!.split("#")[1])));
  $("script, style, noscript").remove();
  // Join text nodes with spaces: .text() glues neighbours ("me@x.com" + "Get" -> "me@x.comGet").
  const texts: string[] = [];
  $("body *").contents().each((_, n) => { if (n.type === "text") texts.push(n.data); });
  add(texts.join(" "));

  const base = new URL(pageUrl);
  const contactLinks = new Set<string>();
  $("a[href]").each((_, a) => {
    const href = $(a).attr("href")!;
    const label = `${href} ${$(a).text()}`.toLowerCase();
    if (!/contact|about|team|staff|people/.test(label)) return;
    try {
      const u = new URL(href, base);
      u.hash = "";
      if (/^https?:$/.test(u.protocol) && u.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "")
          && u.href !== base.href) contactLinks.add(u.href);
    } catch { /* bad href */ }
  });
  // Contact pages first, then about/team pages.
  const links = [...contactLinks].sort((a, b) => Number(!/contact/i.test(a)) - Number(!/contact/i.test(b)));
  return { emails: [...found], contactLinks: links };
}

/** Add a missing scheme and drop tracking parameters: "site.com?utm_source=x" -> "https://site.com/". */
export function normalizeWebsite(raw: string): string {
  const s = raw.trim();
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    [...u.searchParams.keys()].filter((k) => k.startsWith("utm_")).forEach((k) => u.searchParams.delete(k));
    return u.href;
  } catch {
    return s;
  }
}

/**
 * The structured result of one run, printed as the last line on stdout so the desktop app can read
 * it (the human-readable "Done." line stays on stderr). One line: `BLUEBOOK_RESULT {json}`.
 *
 * Common fields (every mode):
 *   records_processed  companies this run looked at
 *   new_records        companies newly saved to the database (only the search adds companies)
 *   emails_found       email addresses found this run
 *   verified_emails    the subset of emails_found we are confident belong to the company. Kept
 *                      deliberately conservative:
 *                      - emails step: addresses the scraper read directly off the company's own
 *                        website, counted only when that website came from the Blue Book listing
 *                        (agent_confidence IS NULL) or from an agent finding with confidence
 *                        "high". Emails off a website the agent found at "medium" don't count.
 *                      - agent step: addresses saved from findings with agent_confidence "high"
 *                        (the top of high | medium | low | none). "medium" emails are saved but
 *                        not counted as verified; low/none emails are never saved.
 *                      - search and details steps find no emails: 0.
 * Each mode adds a few extras (websites_found, unreachable, candidates, ...).
 */
export const RESULT_PREFIX = "BLUEBOOK_RESULT ";
export interface BluebookResult {
  mode: "search" | "details" | "emails" | "agent";
  records_processed: number;
  new_records: number;
  emails_found: number;
  verified_emails: number;
  [extra: string]: unknown;
}
export const resultLine = (r: BluebookResult) => RESULT_PREFIX + JSON.stringify(r);
export function printResult(r: BluebookResult) {
  console.log(resultLine(r));
}

/** Visit a company's website (home page + up to 2 contact/about pages) and collect emails. */
async function findEmails(client: Client, website: string): Promise<string[] | null> {
  // Many sites no longer answer on plain http, so try https first and fall back to http.
  const url = normalizeWebsite(website);
  const https = url.replace(/^http:/i, "https:");
  let home = await client.getPage(https);
  if (!home && https !== url) home = await client.getPage(url);
  if (!home) return null;
  const { emails, contactLinks } = parseEmails(home.html, home.url);
  const all = new Set(emails);
  for (const link of contactLinks.slice(0, 2)) {
    const page = await client.getPage(link);
    if (page) parseEmails(page.html, page.url).emails.forEach((e) => all.add(e));
  }
  // Addresses on the company's own domain first; cap the list (big firms list dozens).
  const domain = new URL(home.url).hostname.replace(/^www\./, "");
  return [...all]
    .sort((a, b) => Number(!a.endsWith(`@${domain}`)) - Number(!b.endsWith(`@${domain}`)))
    .slice(0, 10);
}

/** Save a company's profile trades. Trades already saved for the company are left untouched. */
async function saveTrades(db: pg.Client, proviewId: string, trades: Trade[]) {
  for (const t of trades) {
    await db.query(
      `INSERT INTO company_trades (proview_id, trade_code, trade_name, services)
       VALUES ($1, $2, $3, NULLIF($4, ''))
       ON CONFLICT (proview_id, trade_name) DO NOTHING`,
      [proviewId, t.code, t.name, t.services.join(", ")],
    );
  }
}

/**
 * Fetch the Blue Book profile page for saved companies not checked yet (saved by a search run
 * without --details) and fill in city/state/zip, phone, website and the company's trades.
 * Only empty fields are filled; nothing already saved is overwritten.
 */
async function fillDetails(db: pg.Client, client: Client, limit?: number) {
  const res = await db.query<{ proview_id: string; company: string; profile_url: string }>(
    `SELECT proview_id, company, profile_url FROM companies
     WHERE details_checked_at IS NULL
     ORDER BY company ${limit ? `LIMIT ${Math.floor(limit)}` : ""}`,
  );
  console.error(`${res.rows.length} companies need details.`);
  let i = 0;
  let withSite = 0;
  for (const r of res.rows) {
    const html = await client.get(r.profile_url);
    if (!html) {
      console.error(`(${++i}/${res.rows.length}) ${r.company}: page unavailable, will retry next run`);
      continue;
    }
    const d = parseContact(html);
    const trades = parseTrades(html);
    if (d.website) withSite++;
    const summary = [d.cityStateZip, d.phone, d.website].filter(Boolean).join(" | ") || "no contact details listed";
    console.error(`(${++i}/${res.rows.length}) ${r.company}: ${summary} | ${trades.length} trades`);
    await db.query("BEGIN");
    try {
      await db.query(
        `UPDATE companies SET
           city_state_zip = COALESCE(city_state_zip, NULLIF($2, '')),
           phone          = COALESCE(phone, NULLIF($3, '')),
           website        = COALESCE(website, NULLIF($4, '')),
           details_checked_at = now()
         WHERE proview_id = $1`,
        [r.proview_id, d.cityStateZip, d.phone, d.website],
      );
      await saveTrades(db, r.proview_id, trades);
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  }
  console.error(`\nDone. ${withSite} of ${res.rows.length} companies list a website. Run "npm run emails" next.`);
  printResult({
    mode: "details", records_processed: i, new_records: 0, emails_found: 0, verified_emails: 0,
    websites_found: withSite, candidates: res.rows.length,
  });
}

/** Fill in emails for saved companies that have a website and haven't been checked yet. */
async function fillEmails(db: pg.Client, client: Client, limit?: number, recheck = false) {
  const res = await db.query<{ proview_id: string; company: string; website: string; agent_confidence: string | null }>(
    `SELECT proview_id, company, website, agent_confidence FROM companies
     WHERE website IS NOT NULL ${recheck ? "" : "AND emails_checked_at IS NULL"}
     ORDER BY company ${limit ? `LIMIT ${Math.floor(limit)}` : ""}`,
  );
  console.error(`${res.rows.length} companies to check.`);
  let i = 0;
  let withEmail = 0;
  let unreachable = 0;
  let emailsFound = 0;
  let verified = 0;
  for (const r of res.rows) {
    console.error(`(${++i}/${res.rows.length}) ${r.company} - ${r.website}`);
    let emails: string[] | null = null;
    try {
      emails = await findEmails(client, r.website);
    } catch (e) {
      console.error(`  ! ${(e as Error).message}`);
    }
    if (emails?.length) withEmail++;
    if (emails === null) unreachable++;
    emailsFound += emails?.length ?? 0;
    // See RESULT_PREFIX: emails off a website the agent wasn't sure of aren't counted as verified.
    if (r.agent_confidence == null || r.agent_confidence === "high") verified += emails?.length ?? 0;
    console.error(emails === null ? "  site unreachable" : `  ${emails.length ? emails.join(", ") : "no email found"}`);
    // Unreachable sites stay unchecked so the next run tries again. Sites that loaded are marked
    // checked even with no email, so re-runs skip them (use --recheck to redo).
    if (emails === null) continue;
    await db.query(
      "UPDATE companies SET emails = $2, emails_checked_at = now() WHERE proview_id = $1",
      [r.proview_id, emails?.length ? emails.join(", ") : null],
    );
  }
  console.error(`\nDone. Found emails for ${withEmail} of ${res.rows.length} companies.`);
  printResult({
    mode: "emails", records_processed: res.rows.length, new_records: 0, emails_found: emailsFound,
    verified_emails: verified, companies_with_email: withEmail, unreachable,
  });
}

export function parseResults(html: string): { companies: Company[]; totalPages: number } {
  const $ = cheerio.load(html);
  const companies: Company[] = [];
  $("div.single_result_wrapper").each((_, el) => {
    const card = $(el);
    const id = card.attr("data-proviewid");
    const name = card.find("h3.cname").first().text().trim();
    if (!id || !name) return;
    const profile = card.attr("data-proview-url") || `/iProView/${id}/`;
    const contact = card.find("a.contact-us-btn").attr("href") || `${profile}locations-contacts/`;
    companies.push({
      proviewId: id,
      company: name,
      profileUrl: new URL(profile, BASE).href,
      contactUrl: new URL(contact, BASE).href,
    });
  });
  let totalPages = 1;
  $("a").each((_, a) => {
    const m = $(a).text().match(/Page \d+ of (\d+)/);
    if (m) totalPages = Math.max(totalPages, Number(m[1]));
  });
  return { companies, totalPages };
}

/** Trades from a profile page's "What We Do" section; each is tagged with its Blue Book trade code. */
export function parseTrades(html: string): Trade[] {
  const $ = cheerio.load(html);
  const trades: Trade[] = [];
  $(".accordion-item[id^='v-pills-']").each((_, el) => {
    const item = $(el);
    const code = Number(item.attr("id")!.slice("v-pills-".length));
    const name = item.find(".accordion-header strong").first().text().replace(/\s+/g, " ").trim();
    if (!code || !name) return;
    // The first carousel slide lists the services; later slides repeat them as detail cards.
    const services = new Set<string>();
    item.find(".carousel-item").first().find("span").each((_, s) => {
      const t = $(s).text().replace(/\s+/g, " ").trim();
      if (t) services.add(t);
    });
    if (!trades.some((t) => t.code === code)) trades.push({ code, name, services: [...services] });
  });

  // Basic listings show trades as a plain list with no codes. The page's search links pair each
  // trade name with its code ("searchTerm=Engineers--Consulting&class=1750"); use those.
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const codeByName = new Map<string, number>();
  for (const m of html.matchAll(/searchTerm=([^"&]+)&(?:amp;)?class=(\d+)/g)) {
    let name = m[1].replace(/\+/g, " ");
    try { name = decodeURIComponent(name); } catch { /* keep as is */ }
    codeByName.set(norm(cheerio.load(name).text()), Number(m[2]));
  }
  for (const [code, name] of Object.entries(TRADES)) {
    const key = norm(name.replace(/\s*\(.*\)$/, "")); // "Engineers--Consulting (Field Engineering)"
    if (!codeByName.has(key)) codeByName.set(key, Number(code));
  }
  $("#v-pills-tabContent li strong").each((_, el) => {
    const name = $(el).text().replace(/\s+/g, " ").trim();
    const code = codeByName.get(norm(name));
    if (!name || trades.some((t) => (code && t.code === code) || norm(t.name) === norm(name))) return;
    trades.push({ code: code ?? null, name, services: [] });
  });
  return trades;
}

export function parseContact(html: string) {
  const $ = cheerio.load(html);
  const href = $("a.pvInfo-website").first().attr("href") ?? "";
  const website = href ? normalizeWebsite(href) : "";
  return {
    cityStateZip: $(".company-head-span").first().text().replace(/\s+/g, " ").trim(),
    phone: $('[itemprop="telephone"]').first().text().trim(),
    website,
  };
}

async function* search(client: Client, trade: number, region: number, maxPages?: number) {
  let page = 1;
  let total = 1;
  while (page <= total) {
    const url = `${BASE}/search.html?class=${trade}&region=${region}&searchsrc=index&page=${page}`;
    const html = await client.get(url);
    if (!html) break;
    const { companies, totalPages } = parseResults(html);
    total = maxPages ? Math.min(totalPages, maxPages) : totalPages;
    console.error(`  page ${page}/${total}: ${companies.length} companies`);
    if (!companies.length) break;
    yield* companies;
    page++;
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  proview_id     text PRIMARY KEY,
  company        text NOT NULL,
  city_state_zip text,
  phone          text,
  website        text,
  profile_url    text,
  contact_url    text,
  first_seen     timestamptz NOT NULL DEFAULT now(),
  last_seen      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS company_listings (
  proview_id  text NOT NULL REFERENCES companies(proview_id) ON DELETE CASCADE,
  trade_code  integer NOT NULL,
  trade_name  text NOT NULL,
  region_code integer NOT NULL,
  region_name text NOT NULL,
  last_seen   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (proview_id, trade_code, region_code)
);
CREATE INDEX IF NOT EXISTS company_listings_trade_region ON company_listings (trade_code, region_code);
CREATE TABLE IF NOT EXISTS company_trades (
  proview_id text NOT NULL REFERENCES companies(proview_id) ON DELETE CASCADE,
  trade_code integer, -- empty when the profile doesn't give the trade's code
  trade_name text NOT NULL,
  services   text,
  PRIMARY KEY (proview_id, trade_name)
);
CREATE INDEX IF NOT EXISTS company_trades_trade ON company_trades (trade_code);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS emails text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS emails_checked_at timestamptz;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS details_checked_at timestamptz;
`;

const DEFAULT_DB_URL = "postgres://postgres@localhost:5432/bluebook";

/**
 * Connect to the database, creating it first if it does not exist, and create the tables.
 * Creating the database connects to the server's "postgres" database with the same credentials.
 */
export async function openDatabase(url = process.env.DATABASE_URL ?? DEFAULT_DB_URL): Promise<pg.Client> {
  let db = new pg.Client({ connectionString: url });
  try {
    await db.connect();
  } catch (e) {
    if ((e as { code?: string }).code !== "3D000") throw e; // 3D000 = database does not exist
    const target = new URL(url);
    const name = decodeURIComponent(target.pathname.slice(1));
    const admin = new URL(url);
    admin.pathname = "/postgres";
    const adminDb = new pg.Client({ connectionString: admin.href });
    await adminDb.connect();
    try {
      await adminDb.query(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
      console.error(`Created database "${name}".`);
    } finally {
      await adminDb.end();
    }
    db = new pg.Client({ connectionString: url });
    await db.connect();
  }
  await db.query(SCHEMA);
  return db;
}

/** IDs among `ids` that are already in the companies table. */
async function existingIds(db: pg.Client, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const res = await db.query<{ proview_id: string }>(
    "SELECT proview_id FROM companies WHERE proview_id = ANY($1)",
    [ids],
  );
  return new Set(res.rows.map((r) => r.proview_id));
}

/**
 * Insert new companies and the trade/region listings they were found under, in one transaction.
 * Records that already exist are left untouched. Returns how many companies were new.
 */
async function saveRows(db: pg.Client, rows: Iterable<Row>): Promise<number> {
  let added = 0;
  await db.query("BEGIN");
  try {
    for (const r of rows) {
      const res = await db.query(
        `INSERT INTO companies (proview_id, company, city_state_zip, phone, website, profile_url, contact_url,
                                details_checked_at)
         VALUES ($1, $2, NULLIF($3, ''), NULLIF($4, ''), NULLIF($5, ''), $6, $7, $8)
         ON CONFLICT (proview_id) DO NOTHING`,
        [r.proviewId, r.company, r.cityStateZip ?? "", r.phone ?? "", r.website ?? "", r.profileUrl, r.contactUrl,
         r.trades ? new Date() : null],
      );
      const isNew = (res.rowCount ?? 0) > 0;
      added += Number(isNew);
      if (isNew && r.trades) await saveTrades(db, r.proviewId, r.trades);
      for (const l of r.listings.values()) {
        await db.query(
          `INSERT INTO company_listings (proview_id, trade_code, trade_name, region_code, region_name)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (proview_id, trade_code, region_code) DO NOTHING`,
          [r.proviewId, l.trade, l.tradeName, l.region, l.regionName],
        );
      }
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
  return added;
}

function printList() {
  console.log("Trades (--trades: code, name keyword, or group):");
  for (const [c, n] of Object.entries(TRADES)) console.log(`  ${c.padStart(5)}  ${n}`);
  console.log(`  groups: ${Object.keys(TRADE_GROUPS).join(", ")}`);
  console.log("\nLocations (--location: code, name keyword, or group):");
  for (const [c, n] of Object.entries(REGIONS)) console.log(`  ${c.padStart(5)}  ${n}`);
  console.log("\nStates (--location: name or two-letter code):");
  for (const [code, s] of Object.entries(STATES)) {
    const covered = s.regions.length ? `regions ${s.regions.join(", ")}` : "no Blue Book region";
    console.log(`  ${code.toUpperCase()}  ${s.name.padEnd(21)} ${covered}`);
  }
  console.log(`\nUS areas: usa, ${Object.keys(US_AREAS).join(", ")}`);
  console.log("Metros: socal, norcal, nyc, dc metro, bay area");
}

async function main() {
  const { values } = parseArgs({
    options: {
      trades: { type: "string", short: "t", multiple: true },
      location: { type: "string", short: "l", multiple: true },
      details: { type: "boolean", default: false },
      "max-pages": { type: "string" },
      delay: { type: "string" },
      db: { type: "string" },
      setup: { type: "boolean", default: false },
      emails: { type: "boolean", default: false },
      "fill-details": { type: "boolean", default: false },
      recheck: { type: "boolean", default: false },
      limit: { type: "string" },
      list: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.list) return printList();
  if (values.setup) {
    const db = await openDatabase(values.db);
    await db.end();
    console.error("Database and tables are ready.");
    return;
  }
  if (values["fill-details"]) {
    const db = await openDatabase(values.db);
    const client = new Client(Number(values.delay ?? 2) * 1000);
    try {
      await fillDetails(db, client, values.limit ? Number(values.limit) : undefined);
    } finally {
      await db.end();
    }
    return;
  }
  if (values.emails) {
    const db = await openDatabase(values.db);
    // Company websites are all different hosts: one try per URL (https, then http), shorter timeout, 1s between requests.
    // Identify plainly; sites that block automated visitors are left alone and count as unreachable.
    const client = new Client(Number(values.delay ?? 1) * 1000, 1, 15_000,
      "Mozilla/5.0 (compatible; bluebook-search/1.0)");
    try {
      await fillEmails(db, client, values.limit ? Number(values.limit) : undefined, values.recheck);
    } finally {
      await db.end();
    }
    return;
  }
  if (values.help || !values.trades || !values.location) {
    console.log(
      `Usage: npx tsx bluebook-search.ts --location <loc> --trades <trade> [options]

  -l, --location   Region code, name keyword, group or "all" (e.g. california, "san diego", 9,33)
  -t, --trades     Trade code, name keyword, group or "all" (e.g. engineering, surveyors, 1750)
      --details    Also fetch each company's profile page (city/state/zip, phone, website, trades)
      --max-pages  Limit pages per trade/region (for testing)
      --delay      Seconds between requests (default 2; 1 with --emails)
      --db         Postgres connection string
                   (default DATABASE_URL or postgres://postgres@localhost:5432/bluebook)
      --setup      Only create the database and tables (done automatically on every run)
      --fill-details  Fetch profile details and trades for saved companies not checked yet
                   (companies saved without --details; --limit N to cap)
      --emails     Visit saved companies' websites and save the email addresses found
                   (only companies not checked yet; --recheck to redo all, --limit N to cap)
      --list       Show all trade and location codes`,
    );
    return;
  }

  const trades = resolve(values.trades, TRADES, TRADE_GROUPS, "trade");
  const regions = resolve(values.location, REGIONS, LOCATION_GROUPS, "location");
  const maxPages = values["max-pages"] ? Number(values["max-pages"]) : undefined;
  const client = new Client(Number(values.delay ?? 2) * 1000);

  // Connect before scraping so a bad connection fails fast.
  const db = await openDatabase(values.db);

  console.error(`Regions: ${regions.map((r) => REGIONS[r] ?? r).join(" | ")}`);
  console.error(`Trades:  ${trades.map((t) => TRADES[t] ?? t).join(" | ")}`);

  // Each trade/region search is saved as soon as it finishes, so a long run keeps its progress
  // if it is interrupted. Re-running is safe: existing records are skipped.
  const seen = new Set<string>(); // companies saved this run
  const detailed = new Set<string>(); // companies whose contact page was fetched this run
  const total = regions.length * trades.length;
  let n = 0;
  let totalAdded = 0;
  try {
    for (const region of regions) {
      for (const trade of trades) {
        const tName = TRADES[trade] ?? `class ${trade}`;
        const rName = REGIONS[region] ?? `region ${region}`;
        console.error(`\n(${++n}/${total}) [${rName}] ${tName}`);
        const rows = new Map<string, Row>();
        for await (const c of search(client, trade, region, maxPages)) {
          const listing = { trade, tradeName: tName, region, regionName: rName };
          rows.set(c.proviewId, { ...c, listings: new Map([[`${trade}:${region}`, listing]]) });
        }
        if (values.details) {
          // Companies already in the database won't be saved again, so don't fetch their details.
          const existing = await existingIds(db, [...rows.keys()]);
          for (const row of rows.values()) {
            if (existing.has(row.proviewId) || detailed.has(row.proviewId)) continue;
            detailed.add(row.proviewId);
            console.error(`  details: ${row.company}`);
            // The profile page has the contact details and the company's trades.
            const html = await client.get(row.profileUrl);
            if (html) Object.assign(row, parseContact(html), { trades: parseTrades(html) });
          }
        }
        const added = await saveRows(db, rows.values());
        totalAdded += added;
        rows.forEach((_, id) => seen.add(id));
        console.error(`  ${added} new, ${rows.size - added} already in database (${seen.size} unique so far)`);
      }
    }
  } finally {
    await db.end();
  }
  console.error(`\nDone. ${seen.size} unique companies found, ${totalAdded} new saved to the database.`);
  printResult({
    mode: "search", records_processed: seen.size, new_records: totalAdded, emails_found: 0, verified_emails: 0,
    searches: total, with_details: detailed.size,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
