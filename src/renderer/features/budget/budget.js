// The Budget vs actual page: projects with budget lines and expenses, typed in by hand and saved
// on this computer (services/budget.service.js). Totals come from the main process (lib/budget.js).
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { money, shortDate } from "../../shared/lib/accounting.js";

let data = null;     // { projects, expenses, summary, categories }
let selected = null; // the project shown below the table
let editingProject = null;
let editingExpense = null;

const text = (v, className = "") => el("td", { className, textContent: v ?? "" });
const amount = (v, className = "") => el("td", { className: `num nowrap ${className}`, textContent: money(v) });
const remaining = (v) => amount(v, v < 0 ? "over" : "");
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/** A bar showing the share of budget used; "—" when there is no budget. */
function usedCell(actual, budget) {
  if (!(budget > 0)) return el("td", { className: actual > 0 ? "over" : "muted", textContent: actual > 0 ? "No budget" : "—" });
  const share = actual / budget;
  const fill = el("span", { className: share > 1 ? "over" : share > 0.9 ? "near" : "" });
  fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`; // CSSOM: allowed by the page's CSP, unlike a style attribute
  return el("td", { className: "nowrap" },
    el("span", { className: "budget-bar" }, fill),
    el("span", { className: `budget-pct${share > 1 ? " over" : ""}`, textContent: `${Math.round(share * 100)}%` }));
}

function smallButton(label, onClick, className = "ghost small") {
  const b = el("button", { type: "button", className, textContent: label });
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return b;
}

function flash(message) {
  $("#budgetSaved").textContent = message;
  show("#budgetSaved", true);
  clearTimeout(flash.t);
  flash.t = setTimeout(() => show("#budgetSaved", false), 3000);
}

function drawStats() {
  const t = data.summary.totals;
  const card = (value, label, hint, warn) => el("div", { className: `stat${warn ? " warn" : ""}` },
    el("div", { className: "stat-value", textContent: value }),
    el("div", { className: "stat-label", textContent: label }),
    hint ? el("div", { className: "stat-hint", textContent: hint }) : null);
  $("#budgetStats").replaceChildren(
    card(money(t.budget), "Total budget", `${t.projects} project${t.projects === 1 ? "" : "s"}`),
    card(money(t.actual), "Actual spent", t.budget > 0 ? `${Math.round((t.actual / t.budget) * 100)}% of budget` : ""),
    card(money(t.remaining), t.remaining < 0 ? "Over budget" : "Remaining", "", t.remaining < 0),
    card(String(t.overCount), "Projects over budget", "", t.overCount > 0));
  show("#budgetStats", t.projects > 0);
}

function drawRows() {
  const words = $("#budgetSearch").value.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = data.summary.rows.filter((r) => words.every((w) => `${r.name} ${r.client}`.toLowerCase().includes(w)));
  $("#budgetRows").replaceChildren(...rows.map((r) => {
    const tr = el("tr", { className: `clickable${r.id === selected ? " selected" : ""}` },
      el("td", {}, el("strong", { textContent: r.name })),
      text(r.client),
      amount(r.budget),
      amount(r.actual),
      remaining(r.remaining),
      usedCell(r.actual, r.budget),
      text(String(r.expenseCount), "num"),
      el("td", { className: "nowrap" }, smallButton("Add expense", () => openExpense({ projectId: r.id })), smallButton("Edit", () => openProject(r.id))));
    tr.addEventListener("click", () => { selected = r.id; drawRows(); drawDetail(); });
    return tr;
  }));
  const none = data.summary.rows.length === 0;
  show("#budgetEmpty", none);
  show("#budgetTable", !none);
  $("#budgetAddExpense").disabled = none;
  $("#budgetExport").disabled = none;
}

function drawDetail() {
  const r = data.summary.rows.find((x) => x.id === selected);
  show("#budgetDetail", !!r);
  if (!r) return;
  $("#budgetDetailTitle").textContent = r.client ? `${r.name} · ${r.client}` : r.name;
  $("#budgetCategoryRows").replaceChildren(
    ...r.categories.map((c) => el("tr", {},
      el("td", {}, c.category, c.unbudgeted ? el("span", { className: "tag", textContent: "unbudgeted" }) : null),
      amount(c.budget), amount(c.actual), remaining(c.remaining), usedCell(c.actual, c.budget))),
    el("tr", { className: "total" }, text("Total"), amount(r.budget), amount(r.actual), remaining(r.remaining), usedCell(r.actual, r.budget)));
  const spent = data.expenses.filter((e) => e.projectId === r.id);
  $("#budgetExpenseRows").replaceChildren(...(spent.length
    ? spent.map((e) => el("tr", {},
      text(shortDate(e.date), "nowrap"), text(e.category), text(e.vendor),
      el("td", { className: "trades", textContent: e.description, title: e.description }),
      amount(e.amount, e.amount < 0 ? "muted" : ""),
      el("td", {}, smallButton("Edit", () => openExpense(e)))))
    : [el("tr", {}, el("td", { colSpan: 6, className: "muted", textContent: "No expenses yet." }))]));
}

function draw(next) {
  data = next;
  if (selected && !data.projects.some((p) => p.id === selected)) selected = null;
  $("#budgetCategories").replaceChildren(...data.categories.map((c) => el("option", { value: c })));
  drawStats();
  drawRows();
  drawDetail();
}

export async function loadBudget() {
  try {
    draw(await api.budgetList());
    showError($("#budgetError"), null);
  } catch (e) {
    showError($("#budgetError"), e);
  }
}

/* ---------- project dialog ---------- */

function lineRow(line = {}) {
  const row = el("div", { className: "row tight budget-line" },
    el("input", { name: "lineCategory", value: line.category ?? "", placeholder: "Category (e.g. Travel)", maxLength: 60 }),
    el("input", { name: "lineAmount", value: line.amount ?? "", placeholder: "0.00", inputMode: "decimal" }));
  row.querySelector("input").setAttribute("list", "budgetCategories");
  row.append(smallButton("Remove", () => { row.remove(); projectTotal(); }));
  row.addEventListener("input", projectTotal);
  return row;
}

const projectLines = () => [...$("#projectLines").children].map((r) => ({
  category: r.querySelector("[name=lineCategory]").value,
  amount: r.querySelector("[name=lineAmount]").value,
}));

function projectTotal() {
  const sum = projectLines().reduce((s, l) => s + (Number(String(l.amount).replace(/[$,\s]/g, "")) || 0), 0);
  $("#projectTotal").textContent = `Total budget: ${money(sum)}`;
}

function openProject(id = null) {
  const p = id ? data.projects.find((x) => x.id === id) : null;
  editingProject = p?.id ?? null;
  const f = $("#projectForm");
  f.reset();
  f.name.value = p?.name ?? "";
  f.client.value = p?.client ?? "";
  f.notes.value = p?.notes ?? "";
  $("#projectDialogTitle").textContent = p ? "Edit project" : "New project";
  $("#projectLines").replaceChildren(...(p?.budgets.length ? p.budgets : [{}]).map(lineRow));
  projectTotal();
  show("#projectDelete", !!p);
  showError($("#projectError"), null);
  $("#projectDialog").showModal();
  f.name.focus();
}

async function saveProject(e) {
  e.preventDefault();
  const f = $("#projectForm");
  try {
    const next = await api.budgetSaveProject({ id: editingProject, name: f.name.value, client: f.client.value, notes: f.notes.value, budgets: projectLines() });
    const isNew = !editingProject;
    if (isNew) selected = next.projects.find((p) => p.name.toLowerCase() === f.name.value.trim().replace(/\s+/g, " ").toLowerCase())?.id ?? selected;
    $("#projectDialog").close();
    draw(next);
    flash(isNew ? "Project created." : "Project saved.");
  } catch (err) {
    showError($("#projectError"), err);
  }
}

async function deleteProject() {
  const p = data.projects.find((x) => x.id === editingProject);
  const n = data.expenses.filter((x) => x.projectId === editingProject).length;
  if (!p || !confirm(`Delete "${p.name}"${n ? ` and its ${n} expense${n === 1 ? "" : "s"}` : ""}? This can't be undone.`)) return;
  try {
    $("#projectDialog").close();
    draw(await api.budgetDeleteProject(p.id));
    flash("Project deleted.");
  } catch (err) {
    showError($("#budgetError"), err);
  }
}

/* ---------- expense dialog ---------- */

function openExpense(x = {}) {
  if (!data.projects.length) return openProject();
  editingExpense = x.id ?? null;
  const f = $("#expenseForm");
  f.reset();
  f.projectId.replaceChildren(...[...data.projects].sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => el("option", { value: p.id, textContent: p.name })));
  f.projectId.value = x.projectId ?? selected ?? data.projects[0].id;
  f.date.value = x.date ?? today();
  f.category.value = x.category ?? "";
  f.amount.value = x.amount ?? "";
  f.vendor.value = x.vendor ?? "";
  f.description.value = x.description ?? "";
  $("#expenseDialogTitle").textContent = editingExpense ? "Edit expense" : "Add expense";
  show("#expenseDelete", !!editingExpense);
  showError($("#expenseError"), null);
  $("#expenseDialog").showModal();
  (editingExpense ? f.amount : f.category).focus();
}

async function saveExpense(e) {
  e.preventDefault();
  const f = $("#expenseForm");
  try {
    const next = await api.budgetSaveExpense({ id: editingExpense, projectId: f.projectId.value, date: f.date.value,
      category: f.category.value, amount: f.amount.value, vendor: f.vendor.value, description: f.description.value });
    selected = f.projectId.value;
    $("#expenseDialog").close();
    draw(next);
    flash(editingExpense ? "Expense saved." : "Expense added.");
  } catch (err) {
    showError($("#expenseError"), err);
  }
}

async function deleteExpense() {
  if (!editingExpense || !confirm("Delete this expense? This can't be undone.")) return;
  try {
    $("#expenseDialog").close();
    draw(await api.budgetDeleteExpense(editingExpense));
    flash("Expense deleted.");
  } catch (err) {
    showError($("#budgetError"), err);
  }
}

async function exportCsv() {
  try {
    const r = await api.budgetExportCsv();
    if (r) flash(`Exported ${r.count} project${r.count === 1 ? "" : "s"} to ${r.filePath}`);
  } catch (err) {
    showError($("#budgetError"), err);
  }
}

export function initBudget() {
  $("#budgetNewProject").addEventListener("click", () => openProject());
  $("#budgetEmptyNew").addEventListener("click", () => openProject());
  $("#budgetAddExpense").addEventListener("click", () => openExpense());
  $("#budgetExport").addEventListener("click", exportCsv);
  $("#budgetSearch").addEventListener("input", () => data && drawRows());
  $("#budgetDetailEdit").addEventListener("click", () => selected && openProject(selected));
  $("#budgetDetailAdd").addEventListener("click", () => openExpense({ projectId: selected }));
  $("#projectAddLine").addEventListener("click", () => { $("#projectLines").append(lineRow()); projectTotal(); });
  $("#projectForm").addEventListener("submit", saveProject);
  $("#projectCancel").addEventListener("click", () => $("#projectDialog").close());
  $("#projectDelete").addEventListener("click", deleteProject);
  $("#expenseForm").addEventListener("submit", saveExpense);
  $("#expenseCancel").addEventListener("click", () => $("#expenseDialog").close());
  $("#expenseDelete").addEventListener("click", deleteExpense);
}
