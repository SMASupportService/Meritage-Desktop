// Budget vs actual per project, entered by hand: the rules (cleaning input, totals, CSV). The
// service (services/budget.service.js) stores it in userData/budgets.json. Amounts are USD.

const CATEGORIES = ["Staff time", "Travel", "Meals & entertainment", "Software & data", "Legal & professional", "Marketing", "Vendors & contractors", "Other"];
const UNCATEGORIZED = "Uncategorized";

/** "$12,500.50", "12500.5", "(300)" (accountant's negative) → number; null when empty or not a number. */
function parseAmount(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[()$,\s-]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100) / 100;
  return negative ? -n : n;
}

const text = (v, max = 200) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const category = (v) => text(v, 60) || UNCATEGORIZED;
const id = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A project as saved: name required; budget lines with an amount of 0 or more, one per category. */
function cleanProject(input = {}, existing = null) {
  const name = text(input.name, 120);
  if (!name) throw new Error("A project needs a name.");
  const lines = new Map();
  for (const line of input.budgets ?? []) {
    const amount = parseAmount(line?.amount);
    const cat = category(line?.category);
    if (amount == null && !text(line?.category)) continue; // an empty row
    if (amount == null || amount < 0) throw new Error(`The budget for "${cat}" must be an amount of 0 or more.`);
    lines.set(cat.toLowerCase(), { category: lines.get(cat.toLowerCase())?.category ?? cat, amount: (lines.get(cat.toLowerCase())?.amount ?? 0) + amount });
  }
  return {
    id: existing?.id ?? id("prj"),
    name,
    client: text(input.client, 120),
    notes: text(input.notes, 1000),
    budgets: [...lines.values()],
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** An expense as saved: an existing project, a date (YYYY-MM-DD), a non-zero amount (negative = refund or credit). */
function cleanExpense(input = {}, projectIds = new Set(), existing = null) {
  if (!projectIds.has(input.projectId)) throw new Error("Pick the project this expense belongs to.");
  const date = text(input.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T12:00:00`).getTime())) throw new Error("Enter the expense date.");
  const amount = parseAmount(input.amount);
  if (amount == null || amount === 0) throw new Error("Enter the expense amount (negative for a refund or credit).");
  return {
    id: existing?.id ?? id("exp"),
    projectId: input.projectId,
    date,
    category: category(input.category),
    vendor: text(input.vendor, 120),
    description: text(input.description, 300),
    amount,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** A CSV cell; typed text starting with = + - @ is prefixed with ' so a spreadsheet never runs it as a formula. */
function csvCell(v) {
  if (typeof v === "number") return String(v);
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const round = (n) => Math.round(n * 100) / 100;

/**
 * One row per project: budget, actual, remaining (budget − actual), share used, and per category
 * (budgeted categories first, in their order, then categories with spending but no budget).
 */
function summarize({ projects = [], expenses = [] } = {}) {
  const rows = projects.map((p) => {
    const spent = expenses.filter((e) => e.projectId === p.id);
    const cats = new Map(p.budgets.map((b) => [b.category.toLowerCase(), { category: b.category, budget: b.amount, actual: 0, count: 0 }]));
    for (const e of spent) {
      const key = e.category.toLowerCase();
      if (!cats.has(key)) cats.set(key, { category: e.category, budget: 0, actual: 0, count: 0, unbudgeted: true });
      const c = cats.get(key);
      c.actual += e.amount;
      c.count++;
    }
    const categories = [...cats.values()].map((c) => ({ ...c, actual: round(c.actual), remaining: round(c.budget - c.actual), over: c.actual > c.budget }));
    const budget = round(p.budgets.reduce((s, b) => s + b.amount, 0));
    const actual = round(spent.reduce((s, e) => s + e.amount, 0));
    return {
      id: p.id, name: p.name, client: p.client, budget, actual,
      remaining: round(budget - actual),
      used: budget > 0 ? actual / budget : null,
      over: actual > budget,
      expenseCount: spent.length,
      lastExpense: spent.reduce((d, e) => (e.date > d ? e.date : d), "") || null,
      categories,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const budget = round(rows.reduce((s, r) => s + r.budget, 0));
  const actual = round(rows.reduce((s, r) => s + r.actual, 0));
  return { rows, totals: { budget, actual, remaining: round(budget - actual), overCount: rows.filter((r) => r.over).length, projects: rows.length } };
}

/** Budget vs actual as CSV: one line per project and category, then each project's total. */
function budgetCsv(store) {
  const head = ["Project", "Client", "Category", "Budget", "Actual", "Remaining", "Used %", "Expenses"];
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : "");
  const lines = [];
  for (const r of summarize(store).rows) {
    for (const c of r.categories) lines.push([r.name, r.client, c.category, c.budget, c.actual, c.remaining, pct(c.actual, c.budget), c.count]);
    lines.push([r.name, r.client, "Total", r.budget, r.actual, r.remaining, pct(r.actual, r.budget), r.expenseCount]);
  }
  return "﻿" + [head.join(","), ...lines.map((l) => l.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

module.exports = { CATEGORIES, UNCATEGORIZED, parseAmount, cleanProject, cleanExpense, summarize, budgetCsv };
