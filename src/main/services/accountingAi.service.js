// Ask Qwen about the Accounting page. One chat call to Ollama with the figures in the message: no
// tools and no web search, so nothing about the accounts ends up in a search query. Nothing is
// saved, and Qwen can't change a budget, an expense or an invoice.
const { qwenConfig } = require("./tools/qwen.runner");
const budget = require("./budget.service");
const crm = require("./crm.service");
const { SYSTEM, accountingFacts, accountingPrompt, staysLocal } = require("../lib/accountingAi");

const TIMEOUT_MS = 10 * 60_000;
let running = null; // the AbortController of the question being answered

function info() {
  const { host, model } = qwenConfig();
  return { host, model, local: staysLocal(host, model), running: !!running };
}

/** Streams the answer to onText; resolves { text, model, stopped, cut }. */
async function ask({ question = "", year, period = "12m" } = {}, onText = () => {}) {
  if (running) throw new Error("Qwen is still answering the last question.");
  const stop = (running = new AbortController());
  const { host, model } = qwenConfig();
  let text = "";
  try {
    const { summary, expenses } = budget.list();
    let billing = null, billingError = "";
    try { billing = await crm.billingOverview({ period }); } catch (e) { billingError = e.message; }
    const facts = accountingFacts({ picture: budget.picture({ year }), summary, expenses, billing, billingError, period });
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS)]);

    const res = await fetch(`${host}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model, stream: true, think: false, keep_alive: "10m",
        options: { num_ctx: 16384, num_predict: 1200, temperature: 0.1 },
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: accountingPrompt(facts, question) }],
      }),
    });
    if (res.status === 404) throw new Error(`${model} is not downloaded. Download it in Settings → Required tools.`);
    if (!res.ok) throw new Error(`Ollama error ${res.status}: ${(await res.text()).slice(0, 200)}`);

    // One JSON object per line; a chunk can end mid-line or mid-character.
    const decoder = new TextDecoder();
    let buffer = "", cut = false;
    const read = (row) => {
      if (!row.trim()) return;
      const m = JSON.parse(row);
      if (m.error) throw new Error(`Ollama: ${m.error}`);
      if (m.message?.content) { text += m.message.content; onText(m.message.content); }
      if (m.done_reason === "length") cut = true;
    };
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const rows = buffer.split("\n");
      buffer = rows.pop();
      rows.forEach(read);
    }
    read(buffer);
    if (!text.trim()) throw new Error("Qwen gave an empty answer. Try again.");
    return { text, model, stopped: false, cut };
  } catch (e) {
    if (stop.signal.aborted) return { text, model, stopped: true, cut: false };
    if (e.name === "TimeoutError") throw new Error("Qwen took longer than 10 minutes to answer.");
    if (e.message === "fetch failed") throw new Error(`Can't reach Ollama at ${host}. Start it in Settings → Required tools.`);
    throw e;
  } finally {
    running = null;
  }
}

const stop = () => { running?.abort(); };

module.exports = { info, ask, stop };
