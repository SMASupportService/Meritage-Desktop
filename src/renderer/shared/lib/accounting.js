// The Accounting page's pure logic: money, dates, filtering and the summary cards. No DOM here.

/** "1 invoice", "3 invoices". */
export const plural = (n, word) => `${n ?? 0} ${word}${n === 1 ? "" : "s"}`;

export const PERIODS = [
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "12m", label: "Last 12 months" },
  { id: "ytd", label: "This year" },
  { id: "all", label: "All time" },
];

/** $1,234.50 (or €, £… by currency code); unknown codes fall back to "1,234.50 XYZ". */
export function money(amount, currency = "usd") {
  const n = Number(amount) || 0;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: String(currency).toUpperCase() }).format(n);
  } catch {
    return `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${String(currency).toUpperCase()}`;
  }
}

/** "Dec 3, 2026" from an ISO date or date-time; "" when missing. */
export function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Whole days an invoice is past due on `now` (0 when not overdue or no due date). */
export function daysOverdue(invoice, now = new Date()) {
  if (invoice?.status !== "overdue" || !invoice.dueDate) return 0;
  return Math.max(0, Math.floor((now - new Date(invoice.dueDate)) / 86_400_000));
}

/** Invoices matching a status ("" = all, "paid", "overdue") and search text (number, customer, email, deal, description). */
export function filterInvoices(invoices = [], { status = "", text = "" } = {}) {
  const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
  return invoices.filter((i) => {
    if (status && i.status !== status) return false;
    if (!words.length) return true;
    const hay = [i.number, i.customerName, i.customerEmail, i.deal?.name, i.description].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * The summary cards, one set per currency: billed, paid, outstanding, received in Stripe, recorded
 * in the CRM (payments that didn't settle a Stripe invoice), MRR, overdue count.
 */
export function summaryCards(data) {
  const currencies = new Set([
    ...(data?.totals ?? []).map((t) => t.currency),
    ...(data?.manualTotals ?? []).map((t) => t.currency),
    ...(data?.mrr ?? []).map((t) => t.currency),
  ]);
  const many = currencies.size > 1;
  const cards = [];
  for (const cur of currencies) {
    const t = data.totals?.find((x) => x.currency === cur) ?? {};
    const manual = data.manualTotals?.find((x) => x.currency === cur);
    const mrr = data.mrr?.find((x) => x.currency === cur);
    const suffix = many ? ` (${cur.toUpperCase()})` : "";
    cards.push(
      { label: `Billed${suffix}`, value: money(t.billed, cur), hint: plural(t.invoiceCount, "invoice") },
      { label: `Paid${suffix}`, value: money(t.paid, cur) },
      { label: `Outstanding${suffix}`, value: money(t.outstanding, cur), hint: t.overdueCount ? `${t.overdueCount} overdue` : "", warn: !!t.overdueCount },
      { label: `Received in Stripe${suffix}`, value: money(t.received, cur), hint: "card and bank payments, net of refunds" },
    );
    if (manual) cards.push({ label: `Recorded in the CRM${suffix}`, value: money(manual.amount, cur), hint: `${plural(manual.count, "payment")} outside Stripe` });
    if (mrr) cards.push({ label: `Monthly recurring${suffix}`, value: money(mrr.amount, cur), hint: `${plural(data.activeSubscriptions, "active subscription")}` });
  }
  return cards;
}

/** The overdue invoices, most overdue first, with the total owed per currency. */
export function overdueSummary(invoices = [], now = new Date()) {
  const rows = invoices.filter((i) => i.status === "overdue")
    .map((i) => ({ ...i, days: daysOverdue(i, now) }))
    .sort((a, b) => b.days - a.days);
  const owed = {};
  for (const r of rows) owed[r.currency] = (owed[r.currency] ?? 0) + (Number(r.amountDue) || 0);
  return { rows, owed: Object.entries(owed).map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })) };
}
