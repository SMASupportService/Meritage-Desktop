#!/usr/bin/env node
/**
 * Research agent: for Blue Book companies with no website or no email, Claude searches the web,
 * opens the results, finds the company's official website and public email addresses, and the
 * script saves what it finds to the database.
 *
 * Uses Claude's server-side web search and web fetch tools (Anthropic runs the searches), so
 * there is no Google scraping and nothing to host besides this script.
 *
 * Run after `npm run details` and `npm run emails`, which fill in what the Blue Book and the
 * companies' own websites provide for free; this agent picks up what those steps could not find.
 *
 * Usage:
 *   npm run agent                     # every company still missing a website or email
 *   npm run agent -- --limit 10       # a batch of 10
 *   npm run agent -- --concurrency 5  # companies researched at the same time (default 3)
 *   npm run agent -- --recheck        # also redo companies the agent already researched
 *
 * Three ways to run it (--provider, or AGENT_PROVIDER):
 *   claude       Claude API. Needs ANTHROPIC_API_KEY; billed per use.
 *   claude-code  Claude through the `claude` command (Claude Code), signed in with a Claude plan.
 *                No API charges; uses the plan's usage limits. CLAUDE_CODE_MODEL picks the model
 *                (e.g. sonnet) and CLAUDE_PATH the command, if it isn't found on its own.
 *   qwen         A local Qwen model through Ollama: no cost. It gets two tools: web_search and
 *                web_fetch (this script opens the page itself). Search uses Ollama's search API
 *                (OLLAMA_API_KEY, free from ollama.com/settings/keys); with no key, or with
 *                QWEN_SEARCH=free, it reads DuckDuckGo / Brave result pages instead, which only
 *                suits small batches. OLLAMA_HOST (default http://localhost:11434) and QWEN_MODEL
 *                (default qwen3.5:9b).
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as cheerio from "cheerio";
import { openDatabase, normalizeWebsite, parseEmails, printResult } from "./bluebook-search.ts";

const MODEL = "claude-opus-5-5";
// Published rates for estimating spend: Claude Opus 5.5 $4 / $20 per million input / output
// tokens; web search $10 per 1,000 searches (web fetch has no per-use fee).
const PRICE = { input: 4 / 1e6, output: 20 / 1e6, cacheRead: 0.4 / 1e6, cacheWrite: 5 / 1e6, search: 10 / 1000 };

const AGENT_SCHEMA = `
ALTER TABLE companies ADD COLUMN IF NOT EXISTS agent_checked_at timestamptz;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS agent_confidence text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS agent_notes text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS agent_sources text;
`;

const Finding = z.object({
  website: z
    .string()
    .nullable()
    .describe("The company's official website home page URL, or null if not found with confidence."),
  emails: z
    .array(z.string())
    .describe("Email addresses you saw published for this company. Empty if none were found."),
  confidence: z
    .enum(["high", "medium", "low", "none"])
    .describe("How sure you are that the website and emails belong to this exact company."),
  sources: z.array(z.string()).describe("URLs of the pages where you found the website and emails."),
  notes: z.string().describe("One or two sentences on how you matched the company, or why nothing was found."),
});
type Finding = z.infer<typeof Finding>;

// Stable across companies so it is cached; the per-company details go in the user message.
const SYSTEM = `You research construction-industry companies listed on The Blue Book (thebluebook.com).
For the company you are given, find its official website and its publicly published email addresses.

How to work:
- Search the web for the company name with its city and state. Try a second search with the phone
  number or a shorter form of the name if the first finds nothing.
- Open the most likely official website and confirm it is the same company: the name, city/state
  or phone should match what you were given. Check its contact or about page for email addresses.
- If the official site lists no email, directory listings (chamber of commerce, BBB, state license
  boards, LinkedIn company pages, industry associations) may show one. Only use an email that is
  shown as this company's address.

Rules:
- Never guess or construct an email address (for example info@ + the domain). Report only addresses
  you actually saw published, and list the pages you saw them on as sources.
- Do not report thebluebook.com, social media profiles, or directory pages as the website. If the
  company has no website of its own, return null for website.
- Different companies often share a name. If you cannot confirm that a site belongs to this company
  (matching location or phone), do not report it; say so in notes and lower the confidence.
- Prefer addresses on the company's own domain; include general inboxes (info@, office@) and
  named people's addresses that the company publishes for contact.
- When you are done, answer with only the requested JSON.`;

interface CompanyRow {
  proview_id: string;
  company: string;
  city_state_zip: string | null;
  phone: string | null;
  website: string | null;
  trades: string | null;
  had_emails?: boolean;
}

interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  searches: number;
}

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;

function describe(c: CompanyRow): string {
  return [
    `Company: ${c.company}`,
    c.city_state_zip && `Location: ${c.city_state_zip}`,
    c.phone && `Phone: ${c.phone}`,
    c.trades && `Trades: ${c.trades}`,
    c.website && `Known website (no email was found on it): ${c.website}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Research one company. Returns null when Claude declines or stops without an answer. */
async function research(client: Anthropic, c: CompanyRow, usage: Usage): Promise<Finding | null> {
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    { role: "user", content: `${describe(c)}\n\nFind this company's official website and email addresses.` },
  ];
  // A long server-side search turn can pause; send it back unchanged to let it continue.
  for (let resume = 0; resume <= 5; resume++) {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // if the model declines, the API retries on a suitable fallback model
      output_config: { effort: "medium", format: betaZodOutputFormat(Finding) },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      tools: [
        { type: "web_search_20260318", name: "web_search", max_uses: 5 },
        { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 },
      ],
      messages,
    });
    const u = response.usage;
    usage.input += u.input_tokens;
    usage.output += u.output_tokens;
    usage.cacheRead += u.cache_read_input_tokens ?? 0;
    usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
    usage.searches += u.server_tool_use?.web_search_requests ?? 0;

    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }
    if (response.stop_reason === "refusal") {
      console.error(`  ! declined (${response.stop_details?.category ?? "no category"})`);
      return null;
    }
    if (response.stop_reason === "max_tokens") {
      console.error("  ! ran out of output tokens");
      return null;
    }
    return response.parsed_output;
  }
  console.error("  ! still searching after 5 resumes, gave up");
  return null;
}

// ---------- Qwen on a local Ollama server ----------

/**
 * Where Qwen runs and how it searches. This script reads it from the environment; the app's
 * Contacts research agent passes its own (from Settings) to askQwen.
 * search "ollama": Ollama's search API (needs apiKey; free with an ollama.com account).
 * search "free": DuckDuckGo / Brave result pages, no key. The sites block scripts after a few
 * dozen searches, so this only suits small batches; the run stops when they block.
 */
export interface QwenConfig { host: string; model: string; search: "ollama" | "free"; apiKey: string }

/** The config from OLLAMA_HOST, QWEN_MODEL, QWEN_SEARCH (unset: "ollama" with a key, else "free") and OLLAMA_API_KEY. */
export function qwenConfigFromEnv(env: NodeJS.ProcessEnv = process.env): QwenConfig {
  const apiKey = env.OLLAMA_API_KEY ?? "";
  return {
    host: (env.OLLAMA_HOST || "http://localhost:11434").replace(/\/+$/, ""),
    model: env.QWEN_MODEL || "qwen3.5:9b",
    search: env.QWEN_SEARCH === "ollama" || env.QWEN_SEARCH === "free" ? env.QWEN_SEARCH : apiKey ? "ollama" : "free",
    apiKey,
  };
}

const QWEN = qwenConfigFromEnv();
const OLLAMA_SEARCH_URL = "https://ollama.com/api/web_search";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const QWEN_MAX_ROUNDS = 10; // tool-calling rounds per company before asking for the answer

/** An error that would hit every company the same way, so the run stops. */
export class FatalError extends Error {
  fatal = true;
}

const QWEN_TOOLS = [
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Search the web. Returns up to 5 results with title, URL and a text snippet.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "web_fetch",
      description: "Open a web page. Returns its title, the email addresses published on it, links to its contact/about pages, and its text.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    },
  },
];

interface OllamaToolCall { function: { name: string; arguments: Record<string, unknown> | string } }
interface OllamaMessage { role: "system" | "user" | "assistant" | "tool"; content: string; tool_calls?: OllamaToolCall[]; tool_name?: string }
interface OllamaChatResponse { message: OllamaMessage; prompt_eval_count?: number; eval_count?: number }

async function ollamaChat(cfg: QwenConfig, body: object, stop?: AbortSignal): Promise<OllamaChatResponse> {
  let r: Response;
  const timeout = AbortSignal.timeout(10 * 60_000);
  try {
    r = await fetch(`${cfg.host}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, stream: false, keep_alive: "10m", options: { num_ctx: 32768, temperature: 0.2 }, ...body }),
      signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
    });
  } catch (e) {
    if (stop?.aborted) throw new Error("Stopped.");
    if ((e as Error).name === "TimeoutError") throw new Error("Qwen took longer than 10 minutes to answer");
    throw new FatalError(`Cannot reach Ollama at ${cfg.host}. Is it running?`);
  }
  if (!r.ok) {
    const text = (await r.text()).slice(0, 300);
    if (r.status === 404) throw new FatalError(`Model "${cfg.model}" is not downloaded. Run: ollama pull ${cfg.model}`);
    throw new Error(`Ollama error ${r.status}: ${text}`);
  }
  return (await r.json()) as OllamaChatResponse;
}

export interface SearchResult { title: string; url: string; snippet: string }

export const formatResults = (results: SearchResult[]) =>
  results.slice(0, 5).map((x, i) => `${i + 1}. ${x.title}\n${x.url}\n${x.snippet.replace(/\s+/g, " ").slice(0, 600)}`)
    .join("\n\n") || "No results.";

async function webSearch(cfg: QwenConfig, query: string): Promise<string> {
  return cfg.search === "free" ? freeSearch(query) : ollamaSearch(cfg, query);
}

// Free search: one search at a time, a few seconds apart. When both sites refuse, stop the run
// rather than keep sending them requests.
const SEARCH_GAP_MS = 3000;
let searchQueue: Promise<unknown> = Promise.resolve();
let lastSearchAt = 0;

function freeSearch(query: string): Promise<string> {
  const run = async () => {
    const wait = lastSearchAt + SEARCH_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSearchAt = Date.now();
    const results = (await duckDuckGo(query)) ?? (await brave(query));
    if (results) return formatResults(results);
    throw new FatalError("DuckDuckGo and Brave are refusing searches from this computer for now. " +
      "Try again later, or use Ollama search (free key at ollama.com/settings/keys).");
  };
  const p = searchQueue.then(run, run);
  searchQueue = p.catch(() => {});
  return p;
}

async function getPage(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(20_000),
    });
    return r.status === 200 ? await r.text() : null;
  } catch {
    return null;
  }
}

/** DuckDuckGo's text-only page. Returns null when blocked or unreachable. */
async function duckDuckGo(query: string): Promise<SearchResult[] | null> {
  const html = await getPage(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`);
  return html ? parseDuckDuckGo(html) : null;
}

/** Results from a DuckDuckGo lite page, or null when the page is a block page. */
export function parseDuckDuckGo(html: string): SearchResult[] | null {
  const $ = cheerio.load(html);
  const results: SearchResult[] = [];
  $("a.result-link").each((_, a) => {
    const href = $(a).attr("href") ?? "";
    let url = href;
    try {
      const u = new URL(href, "https://duckduckgo.com");
      url = u.searchParams.get("uddg") ?? u.href;
    } catch { /* keep as is */ }
    if (/duckduckgo\.com\/y\.js/.test(url)) return; // ads
    const snippet = $(a).closest("tr").nextAll("tr").find("td.result-snippet").first().text();
    results.push({ title: $(a).text().trim(), url, snippet: snippet.trim() });
  });
  // A page with a search form but no results and no "no results" text is a block page.
  if (!results.length && !/No (more )?results/i.test($("body").text())) return null;
  return results;
}

/** Brave Search's page, used when DuckDuckGo blocks. Returns null when blocked or unreachable. */
async function brave(query: string): Promise<SearchResult[] | null> {
  const html = await getPage(`https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`);
  return html ? parseBrave(html) : null;
}

/** Results from a Brave Search page, or null when it has none (a captcha or block page). */
export function parseBrave(html: string): SearchResult[] | null {
  const $ = cheerio.load(html);
  const results: SearchResult[] = [];
  $('div.snippet[data-type="web"]').each((_, el) => {
    const url = $(el).find("a[href^='http']").first().attr("href");
    try {
      if (!url || /brave\.com$/.test(new URL(url).hostname)) return;
    } catch {
      return;
    }
    const title = $(el).find(".search-snippet-title, .title").first().text().trim();
    const snippet = $(el).find(".generic-snippet, .snippet-description").first().text().trim();
    results.push({ title, url, snippet });
  });
  return results.length ? results : null;
}

async function ollamaSearch(cfg: QwenConfig, query: string): Promise<string> {
  const r = await fetch(OLLAMA_SEARCH_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, max_results: 5 }),
    signal: AbortSignal.timeout(30_000),
  });
  if (r.status === 401 || r.status === 403) throw new FatalError("The Ollama API key for web search was refused. Check it in Settings.");
  if (r.status === 429) throw new FatalError("Ollama web search limit reached. Try again later.");
  if (!r.ok) return `Search failed (HTTP ${r.status}).`;
  const { results = [] } = (await r.json()) as { results?: { title?: string; url: string; content?: string }[] };
  return formatResults(results.map((x) => ({ title: x.title ?? "", url: x.url, snippet: x.content ?? "" })));
}

async function webFetch(raw: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(normalizeWebsite(raw));
    if (!/^https?:$/.test(url.protocol)) return "Only http and https pages can be opened.";
  } catch {
    return "Not a valid URL.";
  }
  try {
    const r = await fetch(url, { headers: { "User-Agent": BROWSER_UA }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return `Could not open the page (HTTP ${r.status}).`;
    const type = r.headers.get("content-type") ?? "";
    if (!/html|text/i.test(type)) return `Not a web page (${type || "unknown type"}).`;
    const html = (await r.text()).slice(0, 2_000_000);
    const { emails, contactLinks } = parseEmails(html, r.url);
    const $ = cheerio.load(html);
    $("script, style, noscript, svg").remove();
    return [
      `URL: ${r.url}`,
      `Title: ${$("title").first().text().trim()}`,
      `Emails published on this page: ${emails.join(", ") || "none"}`,
      contactLinks.length ? `Contact/about pages: ${contactLinks.slice(0, 5).join(", ")}` : null,
      `Text: ${$("body").text().replace(/\s+/g, " ").trim().slice(0, 6000)}`,
    ].filter(Boolean).join("\n");
  } catch (e) {
    return `Could not open the page: ${(e as Error).message}`;
  }
}

/** What askQwen needs: the instructions, the question, and the JSON Schema of the answer. */
export interface QwenTask {
  system: string;
  prompt: string;
  schema: object;
  usage?: Pick<Usage, "input" | "output" | "searches">;
  stop?: AbortSignal; // aborting it ends the run with "Stopped."
  maxRounds?: number;
}

/**
 * One question for Qwen, with web_search and web_fetch: it searches for up to maxRounds rounds,
 * then gives its answer as JSON matching task.schema. Returns the parsed JSON, or null when the
 * answer is not JSON. Throws FatalError when no question can work (Ollama down, model missing,
 * search key refused or search blocked).
 */
export async function askQwen(cfg: QwenConfig, task: QwenTask): Promise<unknown> {
  const usage = task.usage ?? { input: 0, output: 0, searches: 0 };
  const messages: OllamaMessage[] = [
    { role: "system", content: task.system },
    { role: "user", content: task.prompt },
  ];
  const count = (res: OllamaChatResponse) => {
    usage.input += res.prompt_eval_count ?? 0;
    usage.output += res.eval_count ?? 0;
  };
  const stopped = () => { if (task.stop?.aborted) throw new Error("Stopped."); };
  for (let round = 0; round < (task.maxRounds ?? QWEN_MAX_ROUNDS); round++) {
    const res = await ollamaChat(cfg, { messages, tools: QWEN_TOOLS }, task.stop);
    count(res);
    const calls = res.message.tool_calls ?? [];
    messages.push({ role: "assistant", content: res.message.content ?? "", ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) break;
    for (const call of calls) {
      stopped();
      let args: Record<string, unknown> = {};
      try {
        args = typeof call.function.arguments === "string" ? JSON.parse(call.function.arguments) : call.function.arguments ?? {};
      } catch { /* leave empty */ }
      let out: string;
      if (call.function.name === "web_search" && typeof args.query === "string") {
        usage.searches++;
        out = await webSearch(cfg, args.query);
      } else if (call.function.name === "web_fetch" && typeof args.url === "string") {
        out = await webFetch(args.url);
      } else {
        out = `Unknown tool or missing argument: ${call.function.name}.`;
      }
      messages.push({ role: "tool", tool_name: call.function.name, content: out });
    }
  }
  stopped();
  // Ask for the answer separately, constrained to the schema; Ollama can't combine that with tools reliably.
  messages.push({ role: "user", content: "Give your final answer now, as JSON only." });
  const res = await ollamaChat(cfg, { messages, format: task.schema, think: false }, task.stop);
  count(res);
  try {
    return JSON.parse(res.message.content);
  } catch {
    return null;
  }
}

/** Research one company with Qwen. Returns null when it gives no usable answer. */
async function researchQwen(c: CompanyRow, usage: Usage): Promise<Finding | null> {
  const answer = await askQwen(QWEN, {
    system: SYSTEM,
    prompt: `${describe(c)}\n\nFind this company's official website and email addresses, using web_search and web_fetch.`,
    schema: z.toJSONSchema(Finding),
    usage,
  });
  const parsed = Finding.safeParse(answer);
  if (!parsed.success) console.error("  ! Qwen's answer was not valid JSON");
  return parsed.success ? parsed.data : null;
}

/** Fail before starting if Ollama is down, the model is missing, or there's no search key. */
export async function checkQwen(cfg: QwenConfig = QWEN) {
  if (cfg.search === "ollama" && !cfg.apiKey) {
    throw new FatalError("Ollama search needs an Ollama API key (free at ollama.com/settings/keys). Add it in Settings, set OLLAMA_API_KEY, or switch to free search.");
  }
  let tags: { models?: { name: string }[] };
  try {
    tags = await (await fetch(`${cfg.host}/api/tags`, { signal: AbortSignal.timeout(5000) })).json();
  } catch {
    throw new FatalError(`Cannot reach Ollama at ${cfg.host}. Is it running?`);
  }
  const names = (tags.models ?? []).map((m) => m.name);
  if (!names.includes(cfg.model) && !names.includes(`${cfg.model}:latest`)) {
    throw new FatalError(`Model "${cfg.model}" is not downloaded. Run: ollama pull ${cfg.model}`);
  }
}

// ---------- Claude through the Claude Code CLI (billed to the user's Claude plan) ----------

const CLAUDE_CODE_MODEL = process.env.CLAUDE_CODE_MODEL || ""; // empty: the plan's default model
const CLAUDE_CODE_TIMEOUT_MS = 10 * 60_000;

/** The `claude` command: CLAUDE_PATH, then PATH, then the usual install folders. */
export function findClaudeCode(): { cmd: string; pre: string[] } | null {
  const win = process.platform === "win32";
  const home = os.homedir();
  const candidates: string[] = [];
  if (process.env.CLAUDE_PATH) candidates.push(process.env.CLAUDE_PATH);
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(dir, win ? "claude.exe" : "claude"));
  }
  if (win) {
    candidates.push(path.join(home, ".local", "bin", "claude.exe"));
    const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    const pkgs = path.join(local, "Microsoft", "WinGet", "Packages");
    try {
      for (const d of fs.readdirSync(pkgs)) {
        if (d.startsWith("Anthropic.ClaudeCode")) candidates.push(path.join(pkgs, d, "claude.exe"));
      }
    } catch { /* no winget packages */ }
  } else {
    candidates.push(path.join(home, ".local", "bin", "claude"), path.join(home, ".claude", "local", "claude"),
      "/opt/homebrew/bin/claude", "/usr/local/bin/claude");
  }
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return { cmd: c, pre: [] };
    } catch { /* not here */ }
  }
  // Installed with npm: run its script with this Node (on Windows the npm launcher is a .cmd file).
  const npmRoots = win ? [path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "npm", "node_modules")]
    : ["/opt/homebrew/lib/node_modules", "/usr/local/lib/node_modules", path.join(home, ".npm-global", "lib", "node_modules")];
  for (const root of npmRoots) {
    const cli = path.join(root, "@anthropic-ai", "claude-code", "cli.js");
    if (fs.existsSync(cli)) return { cmd: process.execPath, pre: [cli] };
  }
  return null;
}

interface ClaudeCodeResult {
  is_error?: boolean;
  subtype?: string;
  result?: string;
  api_error_status?: number | null;
  structured_output?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  modelUsage?: Record<string, { webSearchRequests?: number }>;
}

function runClaudeCode(claude: { cmd: string; pre: string[] }, prompt: string): Promise<ClaudeCodeResult> {
  const args = [
    ...claude.pre, "-p",
    "--output-format", "json",
    // Without the "$schema" line: Claude Code's validator rejects the 2020-12 draft reference.
    "--json-schema", JSON.stringify({ ...z.toJSONSchema(Finding), $schema: undefined }),
    "--tools", "WebSearch,WebFetch",
    "--allowedTools", "WebSearch,WebFetch",
    "--system-prompt", SYSTEM,
    "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
    ...(CLAUDE_CODE_MODEL ? ["--model", CLAUDE_CODE_MODEL] : []),
  ];
  // Without an API key in its environment, Claude Code uses the plan the user signed in with.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  if (!claude.pre.length) delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    const child = spawn(claude.cmd, args, { cwd: os.tmpdir(), env, windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Claude Code took longer than 10 minutes"));
    }, CLAUDE_CODE_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new FatalError(`Could not start Claude Code: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let res: ClaudeCodeResult | null = null;
      try {
        res = JSON.parse(out.trim().split("\n").pop() ?? "");
      } catch { /* not JSON */ }
      if (res) return resolve(res);
      const msg = (err || out).trim().slice(0, 400);
      if (/log ?in|not logged|authenticat|oauth/i.test(msg)) {
        return reject(new FatalError("Claude Code is not signed in. Run `claude` in a terminal once and log in."));
      }
      reject(new Error(`Claude Code exited with code ${code}: ${msg || "no output"}`));
    });
    child.stdin.end(prompt);
  });
}

/** Research one company through Claude Code. Returns null when it gives no usable answer. */
async function researchClaudeCode(claude: { cmd: string; pre: string[] }, c: CompanyRow, usage: Usage): Promise<Finding | null> {
  const res = await runClaudeCode(claude, `${describe(c)}\n\nFind this company's official website and email addresses.`);
  const u = res.usage ?? {};
  usage.input += u.input_tokens ?? 0;
  usage.output += u.output_tokens ?? 0;
  usage.cacheRead += u.cache_read_input_tokens ?? 0;
  usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
  for (const m of Object.values(res.modelUsage ?? {})) usage.searches += m.webSearchRequests ?? 0;
  if (res.is_error) {
    const msg = (res.result ?? res.subtype ?? "unknown error").slice(0, 300);
    if (res.api_error_status === 401 || res.api_error_status === 403 || /log ?in|authenticat/i.test(msg)) {
      throw new FatalError(`Claude Code is not signed in (${msg}). Run \`claude\` in a terminal once and log in.`);
    }
    if (res.api_error_status === 429 || /usage limit|limit reached|rate.?limit/i.test(msg)) {
      throw new FatalError(`Your Claude plan's usage limit was reached: ${msg}`);
    }
    console.error(`  ! Claude Code: ${msg}`);
    return null;
  }
  const parsed = Finding.safeParse(res.structured_output);
  if (!parsed.success) {
    console.error("  ! Claude Code's answer did not match the expected format");
    return null;
  }
  return parsed.data;
}

/** Keep only plausible results: a real http(s) URL, well-formed emails, no Blue Book links. */
export function clean(f: Finding) {
  let website: string | null = null;
  if (f.website && (f.confidence === "high" || f.confidence === "medium")) {
    const url = normalizeWebsite(f.website);
    try {
      const host = new URL(url).hostname;
      if (!/thebluebook\.com$/i.test(host)) website = url;
    } catch { /* not a URL */ }
  }
  const emails =
    f.confidence === "high" || f.confidence === "medium"
      ? [...new Set(f.emails.map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))].slice(0, 10)
      : [];
  return { website, emails };
}

const cost = (u: Usage) =>
  u.input * PRICE.input + u.output * PRICE.output + u.cacheRead * PRICE.cacheRead +
  u.cacheWrite * PRICE.cacheWrite + u.searches * PRICE.search;

async function main() {
  const { values } = parseArgs({
    options: {
      limit: { type: "string" },
      concurrency: { type: "string", default: "3" },
      recheck: { type: "boolean", default: false },
      db: { type: "string" },
      provider: { type: "string", default: process.env.AGENT_PROVIDER || "claude" },
    },
  });
  const provider = values.provider;
  const qwen = provider === "qwen";
  const api = provider === "claude";
  if (!qwen && !api && provider !== "claude-code") {
    throw new FatalError(`Unknown provider "${provider}" (use claude, claude-code or qwen).`);
  }
  if (qwen) await checkQwen();
  const claudeCode = provider === "claude-code" ? findClaudeCode() : null;
  if (provider === "claude-code" && !claudeCode) {
    throw new FatalError("Claude Code is not installed (the `claude` command was not found). Install it from claude.com/claude-code, or set CLAUDE_PATH.");
  }

  const db = await openDatabase(values.db);
  await db.query(AGENT_SCHEMA);
  const client = api ? new Anthropic() : null;
  console.error(
    qwen ? `Using ${QWEN.model} on ${QWEN.host}, ${QWEN.search === "free" ? "no-key search (DuckDuckGo / Brave pages)" : "Ollama search"}.`
      : claudeCode ? `Using Claude Code (${claudeCode.pre[0] ?? claudeCode.cmd}) on your Claude plan${CLAUDE_CODE_MODEL ? `, model ${CLAUDE_CODE_MODEL}` : ""}.`
      : `Using ${MODEL} through the Claude API.`,
  );
  const spent = (u: Usage) => (qwen ? "local model" : claudeCode ? "Claude plan" : `~$${cost(u).toFixed(2)} so far`);

  // Companies still missing a website, or with a website where the email step found nothing.
  // Companies whose Blue Book details or website emails haven't been checked yet are left for
  // `npm run details` / `npm run emails`, which are free.
  const limit = values.limit ? `LIMIT ${Math.floor(Number(values.limit))}` : "";
  const { rows } = await db.query<CompanyRow>(
    `SELECT c.proview_id, c.company, c.city_state_zip, c.phone, c.website,
            (SELECT string_agg(t.trade_name, ', ') FROM company_trades t WHERE t.proview_id = c.proview_id) AS trades,
            (c.emails IS NOT NULL) AS had_emails
     FROM companies c
     WHERE c.details_checked_at IS NOT NULL
       AND (c.website IS NULL OR (c.emails IS NULL AND c.emails_checked_at IS NOT NULL))
       ${values.recheck ? "" : "AND c.agent_checked_at IS NULL"}
     ORDER BY c.company ${limit}`,
  );
  console.error(`${rows.length} companies to research.`);

  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };
  let done = 0;
  let foundSite = 0;
  let foundEmail = 0;
  let emailsSaved = 0; // addresses written (emails are only filled when the company had none)
  let verifiedEmails = 0; // of those, from "high" confidence findings (see RESULT_PREFIX)
  let researched = 0; // companies that got an answer
  let next = 0;

  async function worker() {
    while (next < rows.length) {
      const c = rows[next++];
      let finding: Finding | null = null;
      try {
        finding = client ? await research(client, c, usage)
          : claudeCode ? await researchClaudeCode(claudeCode, c, usage)
          : await researchQwen(c, usage);
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError || e instanceof FatalError) throw e; // no point continuing
        if (e instanceof Anthropic.RateLimitError) console.error(`  ! rate limited on ${c.company}; will retry next run`);
        else if (e instanceof Anthropic.APIError) console.error(`  ! API error ${e.status} on ${c.company}: ${e.message}`);
        else console.error(`  ! ${c.company}: ${(e as Error).message}`);
      }
      done++;
      if (!finding) {
        console.error(`(${done}/${rows.length}) ${c.company}: no answer, will retry next run`);
        continue; // leave unchecked so the next run tries again
      }
      researched++;
      const { website, emails } = clean(finding);
      if (website && !c.website) foundSite++;
      if (emails.length) foundEmail++;
      if (emails.length && !c.had_emails) {
        emailsSaved += emails.length;
        if (finding.confidence === "high") verifiedEmails += emails.length;
      }
      console.error(
        `(${done}/${rows.length}) ${c.company} [${finding.confidence}]: ` +
          `${website ?? "no website"} | ${emails.join(", ") || "no email"} | ${spent(usage)}`,
      );
      // Fill only empty fields; never overwrite what is already saved.
      await db.query(
        `UPDATE companies SET
           website = COALESCE(website, $2),
           emails  = COALESCE(emails, $3),
           agent_checked_at = now(),
           agent_confidence = $4,
           agent_notes      = $5,
           agent_sources    = $6
         WHERE proview_id = $1`,
        [c.proview_id, website, emails.length ? emails.join(", ") : null, finding.confidence,
         finding.notes, finding.sources.join("\n") || null],
      );
    }
  }

  try {
    const n = Math.max(1, Math.floor(Number(values.concurrency)));
    await Promise.all(Array.from({ length: Math.min(n, rows.length) }, worker));
  } finally {
    await db.end();
  }
  console.error(
    `\nDone. Websites found for ${foundSite}, emails for ${foundEmail} of ${rows.length} companies. ` +
      `${usage.searches} web searches, ${usage.input + usage.cacheRead + usage.cacheWrite} input / ` +
      `${usage.output} output tokens${api ? `, estimated cost ~$${cost(usage).toFixed(2)}` : ", no API charges"}.`,
  );
  printResult({
    mode: "agent", records_processed: researched, new_records: 0, emails_found: emailsSaved,
    verified_emails: verifiedEmails, candidates: rows.length, websites_found: foundSite,
    companies_with_email: foundEmail, provider, web_searches: usage.searches,
    ...(api ? { estimated_cost_usd: Number(cost(usage).toFixed(2)) } : {}),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Anthropic.AuthenticationError ? "Claude API key missing or invalid." : (e.message ?? e));
    process.exit(1);
  });
}
