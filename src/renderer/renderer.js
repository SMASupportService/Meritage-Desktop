// Renderer: UI only. Everything privileged goes through window.api (see preload.js).
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
};

function showError(box, err) {
  box.textContent = err ? String(err.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "";
  box.classList.toggle("hidden", !err);
}

// ---------- navigation ----------

$$(".nav").forEach((btn) =>
  btn.addEventListener("click", () => {
    $$(".nav").forEach((b) => b.classList.toggle("active", b === btn));
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${btn.dataset.view}`));
    if (btn.dataset.view === "companies") loadCompanies();
    if (btn.dataset.view === "settings") { loadSettings(); checkTools(); }
  }),
);

// ---------- stats ----------

async function loadStats() {
  const box = $("#stats");
  try {
    const s = await window.api.stats();
    const tile = (label, value, hint) =>
      el("div", { className: "stat" }, el("div", { className: "stat-value", textContent: value.toLocaleString() }),
        el("div", { className: "stat-label", textContent: label }), hint && el("div", { className: "stat-hint", textContent: hint }));
    box.replaceChildren(
      tile("Companies", s.total),
      tile("With website", s.with_website),
      tile("With email", s.with_emails),
      tile("Need details", s.details_pending, "step 2"),
      tile("Need email check", s.emails_pending, "step 3"),
      tile("For agent", s.agent_pending, "step 4"),
    );
    showError($("#runError"), null);
  } catch (e) {
    box.replaceChildren();
    showError($("#runError"), e);
  }
}
$("#refreshStats").addEventListener("click", loadStats);

// ---------- trade / location suggestions ----------

async function loadMeta() {
  try {
    const m = await window.api.getMeta();
    const opt = (value, label) => el("option", { value, label: label ?? "" });
    $("#tradeList").replaceChildren(
      opt("all", "Every trade"),
      ...m.tradeGroups.map((g) => opt(g, "Trade group")),
      ...Object.entries(m.trades).map(([code, name]) => opt(code, name)),
    );
    $("#locationList").replaceChildren(
      opt("all", "Every region"),
      opt("usa", "Whole country"),
      ...Object.values(m.states).filter((s) => s.regions.length).map((s) => opt(s.name.toLowerCase(), "State")),
      ...m.areas.map((a) => opt(a, "US area")),
      ...["socal", "norcal", "nyc", "dc metro", "bay area"].map((a) => opt(a, "Metro")),
      ...Object.entries(m.regions).map(([code, name]) => opt(code, name)),
    );
  } catch (e) {
    appendLog(`Could not load trade and location lists: ${e.message}\n`, "stderr");
  }
}

// ---------- jobs and log ----------

const log = $("#log");
function appendLog(text, stream = "stdout") {
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(el("span", { className: stream, textContent: text }));
  // Keep the log from growing without bound on long runs.
  while (log.childNodes.length > 5000) log.firstChild.remove();
  if (atBottom) log.scrollTop = log.scrollHeight;
}

function setRunning(job) {
  $("#jobStatus").textContent = job ? `Running: ${job}` : "Idle";
  $("#jobStatus").classList.toggle("busy", !!job);
  $("#stopJob").disabled = !job;
  $$(".card button[type=submit], #setupDb, #installPg, #installOllama, #pullModel, #installNode").forEach((b) => (b.disabled = !!job));
}

async function start(job, options = {}) {
  try {
    await window.api.startJob(job, options);
    setRunning(job);
  } catch (e) {
    output(`${cleanError(e)}\n`, "stderr");
  }
}

$$(".card").forEach((form) =>
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const options = {};
    for (const input of form.querySelectorAll("input[name]")) {
      options[input.name] = input.type === "checkbox" ? input.checked : input.value;
    }
    if (form.dataset.job === "agent" && provider === "claude" &&
        !confirm(`The research agent calls the Claude API and costs money${options.limit ? "" : " — no limit is set, so it will research every remaining company"}. Continue?`)) return;
    start(form.dataset.job, options);
  }),
);

$("#setupDb").addEventListener("click", () => start("setup"));
$("#stopJob").addEventListener("click", () => window.api.stopJob());
$("#clearLog").addEventListener("click", () => log.replaceChildren());

window.api.onOutput(({ text, stream }) => output(text, stream));
window.api.onExit(({ job, code, signal }) => {
  const ok = code === 0;
  output(`\n${ok ? "✓" : "✗"} ${job} ${ok ? "finished" : signal || code === null ? "stopped" : `exited with code ${code}`}\n\n`, ok ? "info" : "stderr");
  setRunning(null);
  if (job === "install-postgres" && ok) return void start("setup"); // create the bluebook database on the new server
  if (job === "install-ollama" && ok) return void startOllamaThenPull();
  if (TOOL_JOBS.has(job) || job === "setup") {
    mirrorToTools = false;
    checkTools();
  }
  loadStats();
});

// ---------- required tools (Settings) ----------

const TOOL_JOBS = new Set(["install-postgres", "install-ollama", "download-model", "install-node"]);
const toolLog = $("#toolLog");
let mirrorToTools = false; // while a tool installs, its output also shows in Settings

/** Writes job output to the Run jobs log, and to the Settings tool log while a tool installs. */
function output(text, stream = "stdout") {
  appendLog(text, stream);
  if (!mirrorToTools) return;
  toolLog.classList.remove("hidden");
  toolLog.append(el("span", { className: stream, textContent: text }));
  while (toolLog.childNodes.length > 2000) toolLog.firstChild.remove();
  toolLog.scrollTop = toolLog.scrollHeight;
}

const cleanError = (e) => String(e.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/** Starts a tool install or download; its output streams like a job's. */
async function runTool(fn, job, arg) {
  mirrorToTools = true;
  toolLog.replaceChildren();
  try {
    await fn(arg);
    setRunning(job);
    return true;
  } catch (e) {
    output(`${cleanError(e)}\n`, "stderr");
    mirrorToTools = false;
    return false;
  }
}

function row(prefix, dot, text) {
  $(`#${prefix}Dot`).className = `tool-dot ${dot}`;
  $(`#${prefix}Status`).textContent = text;
}
const show = (id, on) => $(id).classList.toggle("hidden", !on);

async function checkTools() {
  let t;
  try {
    t = await window.api.toolsStatus();
  } catch (e) {
    return row("pg", "bad", `Could not check: ${e.message}`);
  }
  show("#brewRow", t.needsBrew);
  showPostgres(t);
  showOllama(t.ollama, t.provider === "qwen", t.needsBrew);
  showNode(t.node, t.needsBrew);

  // On Run jobs, say what's missing for the jobs to work.
  const missing = [];
  if (!t.reachable || t.authError) missing.push("PostgreSQL");
  const o = t.ollama;
  if (t.provider === "qwen" && !(o.reachable && o.modelReady && o.hasSearchKey)) missing.push("Ollama + Qwen (the research agent is set to Qwen)");
  show("#toolsBanner", missing.length > 0);
  $("#toolsBannerText").textContent = `Not ready yet: ${missing.join(" and ")}. Install or fix it under Required tools in Settings.`;
}

function showPostgres(t) {
  const missing = !t.reachable && !t.installed;
  show("#installPg", missing && t.canInstall);
  show("#pgPassword", missing && t.canInstall && t.platform === "win32");
  if (t.reachable && !t.authError) row("pg", "ok", "is running.");
  else if (t.reachable) row("pg", "warn", "is running but refused the sign-in. Check the password in the connection string below.");
  else if (t.installed) row("pg", "warn", `is installed (${t.installed}) but not answering. Start it, or check the connection string below.`);
  else if (t.needsBrew) row("pg", "bad", "is required. Install Homebrew first.");
  else if (t.canInstall) row("pg", "bad", t.platform === "win32"
    ? "is required. Choose a password for the new database server, then install."
    : "is required.");
  else row("pg", "bad", t.platform === "win32"
    ? "is required. winget isn't available here; install it from postgresql.org/download/windows."
    : "is required. Install it with your system's package manager.");
}

function showOllama(o, needed, needsBrew) {
  show("#installOllama", !o.installed && !o.reachable && o.canInstall);
  show("#startOllama", o.installed && !o.reachable);
  show("#pullModel", o.reachable && !o.modelReady);
  show("#getOllamaKey", o.reachable && o.modelReady && !o.hasSearchKey);
  const why = needed ? "" : " Only needed if the research agent is set to Qwen.";
  const bad = needed ? "bad" : "";
  if (!o.reachable && !o.installed) row("ollama", bad, o.canInstall ? `aren't installed.${why}`
    : needsBrew ? `aren't installed. Install Homebrew first.${why}`
    : `aren't installed. Install Ollama from ollama.com/download.${why}`);
  else if (!o.reachable) row("ollama", needed ? "warn" : "", `are installed, but Ollama isn't running.${why}`);
  else if (!o.modelReady) row("ollama", needed ? "warn" : "", `are half done: Ollama is running, but ${o.model} isn't downloaded yet (several GB).${why}`);
  else if (!o.hasSearchKey) row("ollama", needed ? "warn" : "", needed
    ? `are ready (${o.model}). Add an Ollama API key below so Qwen can search the web.`
    : `are ready (${o.model}). To use Qwen, choose it as the research agent model below and add an Ollama API key for web search.`);
  else row("ollama", "ok", `are ready (${o.model}).`);
}

function showNode(n, needsBrew) {
  show("#installNode", !n.path && n.canInstall);
  if (n.path) row("node", "ok", `${n.version ?? ""} is installed. Not required: the app has Node.js ${n.builtIn} built in.`);
  else row("node", "", `isn't installed. Optional: the app runs on its built-in Node.js ${n.builtIn}. Install it only to run the Blue Book scripts from a terminal.` +
    (n.canInstall ? "" : needsBrew ? " (Install Homebrew first.)" : " Get it from nodejs.org."));
}

/** After installing Ollama: start it, wait for it to answer, then download the Qwen model. */
async function startOllamaThenPull() {
  await window.api.startOllama().catch(() => {});
  output("Starting Ollama…\n", "info");
  for (let i = 0; i < 30; i++) {
    const { ollama } = await window.api.toolsStatus();
    if (ollama.reachable) {
      if (ollama.modelReady) break;
      return void runTool(window.api.pullModel, "download-model");
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  mirrorToTools = false;
  checkTools();
}

$("#recheckTools").addEventListener("click", () => { checkTools(); loadStats(); });
$("#openToolsSettings").addEventListener("click", () => $(".nav[data-view=settings]").click());
$("#installBrew").addEventListener("click", () => window.api.installBrew());
$("#installPg").addEventListener("click", async () => {
  if (await runTool(window.api.installPostgres, "install-postgres", { password: $("#pgPassword").value })) $("#pgPassword").value = "";
});
$("#installOllama").addEventListener("click", () => runTool(window.api.installOllama, "install-ollama"));
$("#pullModel").addEventListener("click", () => runTool(window.api.pullModel, "download-model"));
$("#installNode").addEventListener("click", () => runTool(window.api.installNode, "install-node"));
$("#startOllama").addEventListener("click", async () => {
  await window.api.startOllama().catch((e) => output(`${cleanError(e)}\n`, "stderr"));
  setTimeout(checkTools, 3000);
});
$("#getOllamaKey").addEventListener("click", () => window.api.openExternal("https://ollama.com/settings/keys"));

// ---------- companies ----------

const PAGE = 200;
let offset = 0;

function linkCell(url, label) {
  if (!url) return el("td", { className: "muted", textContent: "—" });
  const a = el("a", { href: "#", textContent: label ?? url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") });
  a.addEventListener("click", (e) => { e.preventDefault(); window.api.openExternal(url); });
  return el("td", {}, a);
}

const query = () => ({ text: $("#companySearch").value, filter: $("#companyFilter").value });

async function loadCompanies() {
  try {
    const { rows, total } = await window.api.companies({ ...query(), limit: PAGE, offset });
    $("#companyRows").replaceChildren(
      ...rows.map((r) => {
        const name = linkCell(r.profile_url, r.company);
        if (r.agent_confidence) name.append(el("span", { className: "tag", textContent: `agent: ${r.agent_confidence}` }));
        return el("tr", {},
          name,
          el("td", { textContent: r.city_state_zip ?? "" }),
          el("td", { className: "nowrap", textContent: r.phone ?? "" }),
          linkCell(r.website),
          el("td", { className: "emails", textContent: r.emails ?? "" }),
          el("td", { className: "trades", textContent: r.trades ?? "", title: r.trades ?? "" }));
      }),
    );
    $("#companyCount").textContent = total
      ? `${(offset + 1).toLocaleString()}–${(offset + rows.length).toLocaleString()} of ${total.toLocaleString()}`
      : "No companies match.";
    $("#prevPage").disabled = offset === 0;
    $("#nextPage").disabled = offset + rows.length >= total;
    showError($("#companiesError"), null);
  } catch (e) {
    $("#companyRows").replaceChildren();
    $("#companyCount").textContent = "";
    showError($("#companiesError"), e);
  }
}

let searchTimer;
$("#companySearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { offset = 0; loadCompanies(); }, 250);
});
$("#companyFilter").addEventListener("change", () => { offset = 0; loadCompanies(); });
$("#prevPage").addEventListener("click", () => { offset = Math.max(0, offset - PAGE); loadCompanies(); });
$("#nextPage").addEventListener("click", () => { offset += PAGE; loadCompanies(); });
$("#exportCsv").addEventListener("click", async () => {
  try {
    const r = await window.api.exportCsv(query());
    if (r) alert(`Exported ${r.count.toLocaleString()} companies to\n${r.filePath}`);
  } catch (e) {
    showError($("#companiesError"), e);
  }
});

// ---------- settings ----------

const form = $("#settingsForm");
let provider = "claude";

/** Shows the settings and agent-card wording for the chosen research model. */
function showProvider(p) {
  provider = p;
  $("#claudeSettings").classList.toggle("hidden", p !== "claude");
  $("#qwenSettings").classList.toggle("hidden", p !== "qwen");
  $("#agentDesc").replaceChildren(...(p === "qwen"
    ? ["Qwen, running on this computer, searches the web for companies still missing a website or email. ",
       el("span", { textContent: "No per-use model cost; slower than Claude." })]
    : ["Claude searches the web for companies still missing a website or email. ",
       el("strong", { textContent: "Uses the Claude API and costs money." })]));
}
form.agentProvider.addEventListener("change", () => showProvider(form.agentProvider.value));
async function loadSettings() {
  const s = await window.api.getSettings();
  form.databaseUrl.value = s.databaseUrl;
  form.nodePath.value = s.nodePath;
  form.apiKey.value = "";
  form.agentProvider.value = s.agentProvider;
  form.qwenModel.value = s.qwenModel;
  form.ollamaHost.value = s.ollamaHost;
  form.ollamaApiKey.value = "";
  form.clearOllamaApiKey.checked = false;
  $("#ollamaKeyState").textContent = s.hasOllamaApiKey
    ? "A key is saved (encrypted). Enter a new one to replace it."
    : s.envOllamaApiKey ? "No key saved; OLLAMA_API_KEY from your environment will be used."
    : "Needed for web search. Create one free at ollama.com/settings/keys.";
  showProvider(s.agentProvider);
  form.clearApiKey.checked = false;
  $("#apiKeyState").textContent = s.hasApiKey
    ? "A key is saved (encrypted). Enter a new one to replace it."
    : s.envApiKey ? "No key saved; ANTHROPIC_API_KEY from your environment will be used." : "No key saved.";
}
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await window.api.setSettings({
      databaseUrl: form.databaseUrl.value.trim(),
      nodePath: form.nodePath.value.trim(),
      apiKey: form.apiKey.value.trim(),
      agentProvider: form.agentProvider.value,
      qwenModel: form.qwenModel.value.trim(),
      ollamaHost: form.ollamaHost.value.trim(),
      ollamaApiKey: form.ollamaApiKey.value.trim(),
      clearOllamaApiKey: form.clearOllamaApiKey.checked,
      clearApiKey: form.clearApiKey.checked,
    });
    await loadSettings();
    checkTools();
    $("#savedMsg").classList.remove("hidden");
    setTimeout(() => $("#savedMsg").classList.add("hidden"), 2000);
    loadStats();
    loadMeta();
  } catch (err) {
    alert(String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  }
});

// ---------- startup ----------

window.api.runningJob().then(setRunning);
loadSettings().then(checkTools);
loadStats();
loadMeta();
