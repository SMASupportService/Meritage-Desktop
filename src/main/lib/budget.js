// Budget vs actual for overhead, marketing, each job and anything else, entered by hand: the rules (cleaning input, totals, CSV). The
// service (services/budget.service.js) stores it in userData/budgets.json. Amounts are USD.

const CATEGORIES = ["Staff time", "Payroll & benefits", "Rent & office", "Utilities", "Insurance", "Taxes & licenses", "Travel", "Meals & entertainment",
  "Software & data", "Legal & professional", "Advertising", "Events", "Marketing", "Vendors & contractors", "Other"];
/** What a budget is for, in the order the total picture lists them. */
const AREAS = [{ id: "overhead", label: "Overhead" }, { id: "marketing", label: "Marketing" }, { id: "job", label: "Jobs" }, { id: "other", label: "Other" }];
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

const thisYear = () => new Date().getFullYear();

/** The year a budget counts in. */
function cleanYear(v) {
  const y = Number(String(v ?? "").trim() || thisYear());
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new Error("Enter the budget year, like 2026.");
  return y;
}

/**
 * A yearly budget (anything but a job) only takes expenses dated in its year. A job is measured
 * over its whole life, so its expenses can fall in any year.
 */
function checkExpenseYears(project, expenses) {
  if (project.area === "job") return;
  const stray = expenses.find((e) => e.projectId === project.id && Number(e.date.slice(0, 4)) !== project.year);
  if (stray) throw new Error(`"${project.name}" is a ${project.year} budget, but an expense is dated ${stray.date}. Use a ${stray.date.slice(0, 4)} budget for it.`);
}

/** A budget ("project" in the saved file) as saved: name, area and year; budget lines with an amount of 0 or more, one per category. */
function cleanProject(input = {}, existing = null) {
  const name = text(input.name, 120);
  if (!name) throw new Error("A budget needs a name.");
  const area = input.area ?? existing?.area ?? "job";
  if (!AREAS.some((a) => a.id === area)) throw new Error("Pick what the budget is for.");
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
    area,
    year: cleanYear(input.year ?? existing?.year),
    client: area === "job" ? text(input.client, 120) : "",
    notes: text(input.notes, 1000),
    budgets: [...lines.values()],
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** An expense as saved: an existing project, a date (YYYY-MM-DD), a non-zero amount (negative = refund or credit). */
function cleanExpense(input = {}, projectIds = new Set(), existing = null) {
  if (!projectIds.has(input.projectId)) throw new Error("Pick the budget this expense belongs to.");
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
 * One row per budget: budget, actual, remaining (budget − actual), share used, and per category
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
      id: p.id, name: p.name, area: p.area, year: p.year, client: p.client, budget, actual,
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

/**
 * The total picture for one year: each area with its budgets, then everything together. Overhead,
 * Marketing and Jobs are always listed, so a missing budget is visible; Other only when used.
 */
function totalPicture(store, year = thisYear()) {
  const rows = summarize(store).rows.filter((r) => r.year === year);
  const sum = (list) => {
    const budget = round(list.reduce((s, r) => s + r.budget, 0));
    const actual = round(list.reduce((s, r) => s + r.actual, 0));
    return { budget, actual, remaining: round(budget - actual), over: actual > budget };
  };
  const areas = AREAS.map((a) => ({ ...a, rows: rows.filter((r) => r.area === a.id) }))
    .filter((a) => a.id !== "other" || a.rows.length)
    .map((a) => ({ ...a, ...sum(a.rows) }));
  const years = [...new Set([year, thisYear(), ...(store.projects ?? []).map((p) => p.year)])].sort((a, b) => b - a);
  return { year, years, areas, totals: { ...sum(rows), overCount: rows.filter((r) => r.over).length, budgets: rows.length } };
}

/** Budget vs actual as CSV: one line per budget and category, then each budget's total. */
function budgetCsv(store) {
  const head = ["Year", "Area", "Name", "Client", "Category", "Budget", "Actual", "Remaining", "Used %", "Expenses"];
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : "");
  const lines = [];
  const order = (r) => AREAS.findIndex((a) => a.id === r.area);
  const rows = summarize(store).rows.sort((a, b) => b.year - a.year || order(a) - order(b) || a.name.localeCompare(b.name));
  for (const r of rows) {
    const what = [r.year, AREAS[order(r)].label, r.name, r.client];
    for (const c of r.categories) lines.push([...what, c.category, c.budget, c.actual, c.remaining, pct(c.actual, c.budget), c.count]);
    lines.push([...what, "Total", r.budget, r.actual, r.remaining, pct(r.actual, r.budget), r.expenseCount]);
  }
  return "﻿" + [head.join(","), ...lines.map((l) => l.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

module.exports = { AREAS, CATEGORIES, checkExpenseYears, totalPicture, UNCATEGORIZED, parseAmount, cleanProject, cleanExpense, summarize, budgetCsv };
