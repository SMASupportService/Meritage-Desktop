// The Accounting page: the CRM's Stripe overview, read-only. Totals, overdue invoices, every paid
// and overdue invoice in the period, and payments recorded by hand in the CRM. Nothing here writes
// to the CRM or Stripe.
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { PERIODS, plural, money, shortDate, filterInvoices, summaryCards, overdueSummary } from "../../shared/lib/accounting.js";

const SHOWN = 500; // invoice rows drawn at once; search narrows the rest
let data = null;
let loading = null;

function linkCell(url, label) {
  if (!url) return el("td", { className: "muted", textContent: label ?? "" });
  const a = el("a", { href: "#", textContent: label ?? "Open" });
  a.addEventListener("click", (e) => { e.preventDefault(); api.openExternal(url); });
  return el("td", {}, a);
}

const text = (v, className = "") => el("td", { className, textContent: v ?? "" });
const amount = (v, cur) => el("td", { className: "num nowrap", textContent: money(v, cur) });
const customer = (i) => el("td", { textContent: i.customerName ?? i.customerEmail ?? "", title: i.customerEmail ?? "" });
const statusChip = (s) => el("td", {}, el("span", { className: `acct-status ${s}`, textContent: s === "overdue" ? "Overdue" : s === "paid" ? "Paid" : s }));

function drawStats() {
  const cards = summaryCards(data);
  $("#acctStats").replaceChildren(...cards.map((c) =>
    el("div", { className: `stat${c.warn ? " warn" : ""}` },
      el("div", { className: "stat-value", textContent: c.value }),
      el("div", { className: "stat-label", textContent: c.label }),
      c.hint ? el("div", { className: "stat-hint", textContent: c.hint }) : null)));
}

function drawOverdue() {
  const { rows, owed } = overdueSummary(data.invoices);
  show("#acctOverdue", rows.length > 0);
  $("#acctOverdueTotal").textContent = owed.length ? `· ${owed.map((o) => money(o.amount, o.currency)).join(" + ")} owed` : "";
  $("#acctOverdueRows").replaceChildren(...rows.map((i) => el("tr", {},
    text(i.number ?? i.id, "nowrap"),
    customer(i),
    text(i.deal?.name),
    text(shortDate(i.dueDate), "nowrap"),
    text(String(i.days), "num"),
    amount(i.amountDue, i.currency),
    linkCell(i.hostedUrl))));
}

function drawInvoices() {
  const rows = filterInvoices(data.invoices, { status: $("#acctStatus").value, text: $("#acctSearch").value });
  $("#acctInvoiceRows").replaceChildren(...rows.slice(0, SHOWN).map((i) => el("tr", {},
    text(i.number ?? i.id, "nowrap"),
    customer(i),
    text(i.deal?.name),
    el("td", { className: "trades", textContent: i.description ?? "", title: i.description ?? "" }),
    text(shortDate(i.created), "nowrap"),
    statusChip(i.status),
    amount(i.total, i.currency),
    amount(i.amountDue, i.currency),
    linkCell(i.hostedUrl ?? i.pdfUrl))));
  const total = data.invoices.length;
  $("#acctInvoiceCount").textContent = rows.length === total
    ? plural(total, "invoice")
    : `${rows.length} of ${plural(total, "invoice")}${rows.length > SHOWN ? ` (first ${SHOWN} shown; search to narrow)` : ""}`;
}

function drawManual() {
  const rows = data.manualPayments ?? [];
  show("#acctManual", rows.length > 0);
  $("#acctManualRows").replaceChildren(...rows.map((p) => el("tr", {},
    text(shortDate(p.paidOn), "nowrap"),
    text(p.deal?.name),
    text(p.method),
    text(p.reference),
    text(p.stripeInvoiceNumber ?? (p.stripeInvoiceId ? p.stripeInvoiceId : "—")),
    text(p.createdBy),
    amount(p.amount, p.currency))));
}

function drawNotice() {
  const notes = [];
  if (data.livemode === false) notes.push("This CRM is connected to Stripe in test mode: these are not real payments.");
  if (data.truncated) notes.push("Stripe returned its maximum of 1,000 invoices for this period, so totals may be short. Pick a shorter period.");
  $("#acctNotice").textContent = notes.join(" ");
  show("#acctNotice", notes.length > 0);
  const renewal = data.nextRenewal ? ` · Next renewal ${shortDate(data.nextRenewal.at)}${data.nextRenewal.customer ? ` (${data.nextRenewal.customer})` : ""}` : "";
  $("#acctSource").textContent = `From Stripe through the CRM (${data.environment ?? "CRM"}) · as of ${new Date(data.fetchedAt).toLocaleString()}${renewal}`;
}

export async function loadAccounting({ fresh = false } = {}) {
  if (loading) return loading;
  $("#acctRefresh").disabled = true;
  $("#acctSource").textContent = fresh ? "Asking Stripe…" : "Loading…";
  loading = (async () => {
    try {
      data = await api.accountingOverview({ period: $("#acctPeriod").value, fresh });
      showError($("#acctError"), null);
      drawNotice();
      drawStats();
      drawOverdue();
      drawInvoices();
      drawManual();
      show("#acctBody", true);
    } catch (e) {
      data = null;
      show("#acctBody", false);
      show("#acctNotice", false);
      $("#acctSource").textContent = "";
      showError($("#acctError"), e);
    } finally {
      $("#acctRefresh").disabled = false;
      loading = null;
    }
  })();
  return loading;
}

/** Hides the page for users the CRM says can't see billing (an older CRM doesn't say: then it shows). */
export function applyAccountingAccess(user) {
  const allowed = user?.permissions?.billing?.view !== false;
  show("#accountingNav", allowed);
}

export function resetAccounting() {
  data = null;
  show("#acctBody", false);
  $("#acctSource").textContent = "";
}

export function initAccounting() {
  $("#acctPeriod").replaceChildren(...PERIODS.map((p) => el("option", { value: p.id, textContent: p.label, selected: p.id === "12m" })));
  $("#acctPeriod").addEventListener("change", () => loadAccounting());
  $("#acctRefresh").addEventListener("click", () => loadAccounting({ fresh: true }));
  $("#acctStatus").addEventListener("change", () => data && drawInvoices());
  $("#acctSearch").addEventListener("input", () => data && drawInvoices());
}
