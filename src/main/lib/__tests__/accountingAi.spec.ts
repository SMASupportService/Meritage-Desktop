import { describe, it, expect } from "vitest";
import { accountingFacts, accountingPrompt, staysLocal } from "../accountingAi.js";
import { summarize, totalPicture } from "../budget.js";

const now = new Date("2026-12-16T12:00:00Z");
const store = {
  projects: [
    { id: "o", name: "Office", area: "overhead", year: 2026, client: "", budgets: [{ category: "Rent & office", amount: 1000 }] },
    { id: "m", name: "Ads", area: "marketing", year: 2026, client: "", budgets: [{ category: "Advertising", amount: 500 }] },
    { id: "old", name: "Old job", area: "job", year: 2025, client: "", budgets: [] },
  ],
  expenses: [
    { projectId: "o", date: "2026-03-01", category: "Rent & office", vendor: "Landlord", description: "", amount: 400 },
    { projectId: "m", date: "2026-04-01", category: "Advertising", vendor: "Agency", description: "Spring", amount: 650.5 },
    { projectId: "old", date: "2025-04-01", category: "Other", vendor: "Secret vendor", description: "", amount: 9 },
  ],
};
const facts = (o = {}) => accountingFacts({ picture: totalPicture(store, 2026), summary: summarize(store), expenses: store.expenses, now, ...o });

describe("accountingFacts", () => {
  it("states every total ready-made, for the chosen year only", () => {
    const f = facts();
    expect(f).toContain("Everything together: budget $1,500.00, spent $1,050.50, $449.50 left, 70% used");
    expect(f).toContain("Marketing in total: budget $500.00, spent $650.50, nothing left, OVERSPENT by $150.50, 130% used");
    expect(f).toContain("Jobs: no budget entered");
    expect(f).toContain("Spending by month: 2026-03 $400.00; 2026-04 $650.50");
    expect(f).not.toContain("Secret vendor");
  });

  it("says when billing is unavailable, or lists overdue invoices oldest first", () => {
    expect(facts({ billingError: "No permission." })).toContain("Not available right now: No permission.");
    const f = facts({ billing: { livemode: false, totals: [{ currency: "usd", billed: 300, paid: 100, outstanding: 200, received: 100, overdueCount: 2 }], invoices: [
      { number: "B", status: "overdue", currency: "usd", amountDue: 50, dueDate: "2026-12-06T12:00:00Z", customerName: "Beta" },
      { number: "A", status: "overdue", currency: "usd", amountDue: 150, dueDate: "2026-11-16T12:00:00Z", customerName: "Acme", deal: { name: "Atlas" } },
      { number: "C", status: "paid", currency: "usd", amountPaid: 100, customerName: "Gamma" }] } });
    expect(f).toContain("TEST mode");
    expect(f).toContain("- A, Acme, deal Atlas: $150.00 owed, 30 days late\n- B, Beta: $50.00 owed, 10 days late");
    expect(f).toContain("Most paid by customer: Gamma $100.00");
  });

  it("works with nothing entered", () => {
    expect(accountingFacts({ picture: totalPicture({}, 2026), summary: summarize({}), now })).toContain("No budgets entered for this year.");
  });
});

describe("accountingPrompt and staysLocal", () => {
  it("asks for a summary when there is no question", () => {
    expect(accountingPrompt("F", " ")).toMatch(/QUESTION\nSummarize/);
    expect(accountingPrompt("F", "Why?")).toMatch(/QUESTION\nWhy\?$/);
  });

  it("knows when figures leave this computer", () => {
    expect(staysLocal("http://localhost:11434", "qwen3.5:9b")).toBe(true);
    expect(staysLocal("http://127.0.0.1:11434", "qwen3.5:cloud")).toBe(false);
    expect(staysLocal("http://10.0.0.5:11434", "qwen3.5:9b")).toBe(false);
    expect(staysLocal("nonsense", "x")).toBe(false);
  });
});
