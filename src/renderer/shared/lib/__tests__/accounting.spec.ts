import { describe, it, expect } from "vitest";
import { money, shortDate, daysOverdue, filterInvoices, summaryCards, overdueSummary } from "../accounting.js";

const inv = (o) => ({ id: "in_1", number: "A-1", status: "paid", currency: "usd", total: 100, amountPaid: 100, amountDue: 0,
  customerName: "Acme", customerEmail: "ap@acme.com", description: "Retainer", deal: null, ...o });

describe("money and dates", () => {
  it("formats by currency", () => {
    expect(money(1234.5)).toBe("$1,234.50");
    expect(money(10, "eur")).toBe("€10.00");
    expect(money(null)).toBe("$0.00");
  });

  it("formats a date or date-time, empty when missing", () => {
    expect(shortDate("2026-12-03")).toBe("Dec 3, 2026");
    expect(shortDate("2026-12-03T15:00:00+00:00")).toMatch(/Dec 3, 2026/);
    expect(shortDate(null)).toBe("");
    expect(shortDate("nope")).toBe("");
  });

  it("counts days overdue only for overdue invoices", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    expect(daysOverdue(inv({ status: "overdue", dueDate: "2026-12-04T12:00:00Z" }), now)).toBe(10);
    expect(daysOverdue(inv({ status: "paid", dueDate: "2026-12-04T12:00:00Z" }), now)).toBe(0);
    expect(daysOverdue(inv({ status: "overdue", dueDate: null }), now)).toBe(0);
  });
});

describe("filterInvoices", () => {
  const list = [
    inv({ id: "1", number: "A-1", customerName: "Acme" }),
    inv({ id: "2", number: "A-2", status: "overdue", customerName: "Beta LLC", deal: { id: 5, name: "Project Benchmark" } }),
  ];

  it("filters by status", () => {
    expect(filterInvoices(list, { status: "overdue" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterInvoices(list, {}).length).toBe(2);
  });

  it("matches every word against number, customer, email, deal and description", () => {
    expect(filterInvoices(list, { text: "benchmark" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterInvoices(list, { text: "acme a-1" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterInvoices(list, { text: "acme zzz" })).toEqual([]);
  });
});

describe("summaryCards", () => {
  it("builds one set of cards for a single currency, without currency suffixes", () => {
    const cards = summaryCards({
      totals: [{ currency: "usd", billed: 5000, paid: 4000, outstanding: 1000, received: 3900, overdueCount: 2, invoiceCount: 7 }],
      manualTotals: [{ currency: "usd", amount: 250, count: 1 }],
      mrr: [{ currency: "usd", amount: 99 }],
      activeSubscriptions: 3,
    });
    expect(cards.map((c) => c.label)).toEqual(["Billed", "Paid", "Outstanding", "Received in Stripe", "Recorded in the CRM", "Monthly recurring"]);
    expect(cards[2]).toMatchObject({ value: "$1,000.00", hint: "2 overdue", warn: true });
    expect(cards[5].hint).toBe("3 active subscriptions");
    expect(cards[4].hint).toBe("1 payment outside Stripe");
  });

  it("labels cards by currency when there is more than one", () => {
    const cards = summaryCards({ totals: [{ currency: "usd", billed: 1 }, { currency: "eur", billed: 2 }] });
    expect(cards.map((c) => c.label)).toContain("Billed (EUR)");
    expect(cards.find((c) => c.label === "Outstanding (USD)").warn).toBe(false);
  });

  it("is empty with no data", () => {
    expect(summaryCards({})).toEqual([]);
  });
});

describe("overdueSummary", () => {
  it("sorts most overdue first and totals what is owed per currency", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    const { rows, owed } = overdueSummary([
      inv({ id: "a", status: "overdue", dueDate: "2026-12-10T12:00:00Z", amountDue: 100.1 }),
      inv({ id: "b", status: "overdue", dueDate: "2026-11-14T12:00:00Z", amountDue: 200.2 }),
      inv({ id: "c", status: "paid" }),
    ], now);
    expect(rows.map((r) => [r.id, r.days])).toEqual([["b", 30], ["a", 4]]);
    expect(owed).toEqual([{ currency: "usd", amount: 300.3 }]);
  });
});
