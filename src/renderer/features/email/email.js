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

async function loadRows() {
  const { rows, total, counts } = await api.emailResults({ ...query(), limit: PAGE, offset });
  $("#emailRows").replaceChildren(...rows.map(row));
  $("#emailCount").textContent = total
    ? `${pageLabel(offset, rows.length, total)} · ${counts.likely.toLocaleString()} likely, ${counts.possible.toLocaleString()} possible`
    : status?.scan.running ? "No outreach found yet." : status?.scan.finishedAt ? "No outreach found." : "";
  $("#emailPrev").disabled = offset === 0;
  $("#emailNext").disabled = offset + rows.length >= total;
  $("#emailExport").disabled = !total;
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
  $("#emailDialogMeta").textContent = `${m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail} · ${m.date ? new Date(m.date).toLocaleString() : ""}${m.firm ? ` · ${m.firm}` : ""}`;
  $("#emailDialogWhy").textContent = `${m.level === "likely" ? "Likely" : "Possible"} outreach: ${m.reasons.join(" ")}`;
  $("#emailDialogText").textContent = m.snippet;
  $("#emailDialog").showModal();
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
  $("#emailDialogClose").addEventListener("click", () => $("#emailDialog").close());
  $("#emailDialogOpen").addEventListener("click", () => { if (current?.link) api.openExternal(current.link); });
  api.onEmailProgress((scan) => {
    if (status) status.scan = scan;
    renderScan(scan);
    if (status && scan.account) { status.account = scan.account; renderConnector(status); }
    loadRows();
  });
}
