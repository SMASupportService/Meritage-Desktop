// Budget vs actual on the Accounting page: the total picture for a year by area (overhead, marketing,
// jobs, other), the categories and expenses of the budget clicked, and the dialogs to enter them.
// Typed in by hand and saved on this computer (services/budget.service.js), so it shows even when
// Stripe or the CRM can't be reached. Totals come from the main process (lib/budget.js).
import { api } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";
import { money, shortDate } from "../../shared/lib/accounting.js";

let data = null;     // { projects, expenses, summary, categories, areas }
let year = null;     // the year shown; null until loaded: this year
let selected = null; // the budget opened below the table
let editingProject = null;
let editingExpense = null;

const text = (v, className = "") => el("td", { className, textContent: v ?? "" });
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

const amountCell = (v, className = "") => el("td", { className: `num nowrap ${className}`, textContent: money(v) });
const remainingCell = (v) => amountCell(v, v < 0 ? "over" : "");

/** A bar showing the share of budget used; "—" when there is no budget and nothing spent. */
function usedCell(actual, budget) {
  if (!(budget > 0)) return el("td", { className: actual > 0 ? "over" : "muted", textContent: actual > 0 ? "No budget" : "—" });
  const share = actual / budget;
  const fill = el("span", { className: share > 1 ? "over" : share > 0.9 ? "near" : "" });
  fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`; // CSSOM: allowed by the page's CSP, unlike a style attribute
  return el("td", { className: "nowrap" },
    el("span", { className: "budget-bar" }, fill),
    el("span", { className: `budget-pct${share > 1 ? " over" : ""}`, textContent: `${Math.round(share * 100)}%` }));
}

const statCard = (value, label, hint, warn) => el("div", { className: `stat${warn ? " warn" : ""}` },
  el("div", { className: "stat-value", textContent: value }),
  el("div", { className: "stat-label", textContent: label }),
  hint ? el("div", { className: "stat-hint", textContent: hint }) : null);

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

const areaLabel = (id) => (id === "job" ? "Job" : data.areas.find((a) => a.id === id)?.label ?? id);

function drawPicture(p) {
  $("#pictureYear").replaceChildren(...p.years.map((y) => el("option", { value: y, textContent: y, selected: y === p.year })));
  const t = p.totals;
  $("#pictureStats").replaceChildren(
    statCard(money(t.budget), "Total budget", `${t.budgets} budget${t.budgets === 1 ? "" : "s"}`),
    statCard(money(t.actual), "Actual spent", t.budget > 0 ? `${Math.round((t.actual / t.budget) * 100)}% of budget` : ""),
    statCard(money(Math.abs(t.remaining)), t.remaining < 0 ? "Over budget" : "Remaining", "", t.remaining < 0),
    statCard(String(t.overCount), "Budgets overspent", "", t.overCount > 0));

  const rows = [];
  for (const a of p.areas) {
    const add = el("button", { type: "button", className: "ghost small", textContent: a.rows.length ? "Add" : "Set budget" });
    add.addEventListener("click", () => openProject(null, a.id));
    rows.push(el("tr", { className: "area" },
      el("td", { textContent: a.label }), amountCell(a.budget), amountCell(a.actual), remainingCell(a.remaining), usedCell(a.actual, a.budget), el("td", {}, add)));
    for (const r of a.rows) {
      const tr = el("tr", { className: `clickable${r.id === selected ? " selected" : ""}`, title: "Show its categories and expenses" },
        el("td", { className: "area-item", textContent: r.client ? `${r.name} · ${r.client}` : r.name }),
        amountCell(r.budget), amountCell(r.actual), remainingCell(r.remaining), usedCell(r.actual, r.budget), el("td"));
      tr.addEventListener("click", () => { selected = r.id === selected ? null : r.id; drawPicture(p); drawDetail(); });
      rows.push(tr);
    }
  }
  rows.push(el("tr", { className: "total" }, el("td", { textContent: "Total" }), amountCell(t.budget), amountCell(t.actual), remainingCell(t.remaining), usedCell(t.actual, t.budget), el("td")));
  $("#pictureRows").replaceChildren(...rows);
  $("#budgetAddExpense").disabled = $("#budgetExport").disabled = data.projects.length === 0;
}

function drawDetail() {
  const r = data.summary.rows.find((x) => x.id === selected);
  show("#budgetDetail", !!r);
  if (!r) return;
  $("#budgetDetailTitle").textContent = r.client ? `${r.name} · ${r.client}` : r.name;
  $("#budgetCategoryRows").replaceChildren(
    ...r.categories.map((c) => el("tr", {},
      el("td", {}, c.category, c.unbudgeted ? el("span", { className: "tag", textContent: "unbudgeted" }) : null),
      amountCell(c.budget), amountCell(c.actual), remainingCell(c.remaining), usedCell(c.actual, c.budget))),
    el("tr", { className: "total" }, text("Total"), amountCell(r.budget), amountCell(r.actual), remainingCell(r.remaining), usedCell(r.actual, r.budget)));
  const spent = data.expenses.filter((e) => e.projectId === r.id);
  $("#budgetExpenseRows").replaceChildren(...(spent.length
    ? spent.map((e) => el("tr", {},
      text(shortDate(e.date), "nowrap"), text(e.category), text(e.vendor),
      el("td", { className: "trades", textContent: e.description, title: e.description }),
      amountCell(e.amount, e.amount < 0 ? "muted" : ""),
      el("td", {}, smallButton("Edit", () => openExpense(e)))))
    : [el("tr", {}, el("td", { colSpan: 6, className: "muted", textContent: "No expenses yet." }))]));
}

/** Shows the saved data; the total picture is for the year chosen. */
async function draw(next) {
  data = next;
  const picture = await api.budgetPicture({ year: year ?? undefined });
  year = picture.year;
  if (!data.projects.some((p) => p.id === selected && p.year === year)) selected = null;
  $("#budgetCategories").replaceChildren(...data.categories.map((c) => el("option", { value: c })));
  drawPicture(picture);
  drawDetail();
}

export async function loadBudget() {
  try {
    await draw(await api.budgetList());
    showError($("#budgetError"), null);
  } catch (e) {
    showError($("#budgetError"), e);
  }
}

/* ---------- budget dialog ---------- */

const HINTS = {
  overhead: "Running costs for the year: rent, payroll, insurance, software…",
  marketing: "Marketing for the year: advertising, events, agencies…",
  job: "One job or project, measured over its whole life. It counts in the year you give it, even if expenses fall in other years.",
  other: "Anything that isn't overhead, marketing or a job.",
};

function areaChanged() {
  const f = $("#projectForm");
  $("#projectAreaHint").textContent = HINTS[f.area.value];
  show("#projectClient", f.area.value === "job");
  f.name.placeholder = f.area.value === "job" ? "Project Atlas" : `${areaLabel(f.area.value)} ${f.year.value}`;
}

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

function openProject(id = null, area = "overhead") {
  const p = id ? data.projects.find((x) => x.id === id) : null;
  editingProject = p?.id ?? null;
  const f = $("#projectForm");
  f.reset();
  f.name.value = p?.name ?? "";
  f.area.replaceChildren(...data.areas.map((a) => el("option", { value: a.id, textContent: areaLabel(a.id) })));
  f.area.value = p?.area ?? area;
  f.year.value = p?.year ?? year ?? new Date().getFullYear();
  areaChanged();
  f.client.value = p?.client ?? "";
  f.notes.value = p?.notes ?? "";
  $("#projectDialogTitle").textContent = p ? "Edit budget" : "New budget";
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
    const next = await api.budgetSaveProject({ id: editingProject, name: f.name.value, area: f.area.value, year: f.year.value, client: f.client.value, notes: f.notes.value, budgets: projectLines() });
    const isNew = !editingProject;
    const had = new Set(data.projects.map((p) => p.id));
    if (isNew) selected = next.projects.find((p) => !had.has(p.id))?.id ?? selected;
    $("#projectDialog").close();
    year = Number(f.year.value) || year; // keep what was just saved in view
    await draw(next);
    flash(isNew ? "Budget created." : "Budget saved.");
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
    await draw(await api.budgetDeleteProject(p.id));
    flash("Budget deleted.");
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
    .map((p) => el("option", { value: p.id, textContent: `${p.name} (${areaLabel(p.area)}, ${p.year})` })));
  f.projectId.value = x.projectId ?? selected ?? (data.projects.find((p) => p.year === year) ?? data.projects[0]).id;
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
    year = next.projects.find((p) => p.id === selected)?.year ?? year;
    await draw(next);
    flash(editingExpense ? "Expense saved." : "Expense added.");
  } catch (err) {
    showError($("#expenseError"), err);
  }
}

async function deleteExpense() {
  if (!editingExpense || !confirm("Delete this expense? This can't be undone.")) return;
  try {
    $("#expenseDialog").close();
    await draw(await api.budgetDeleteExpense(editingExpense));
    flash("Expense deleted.");
  } catch (err) {
    showError($("#budgetError"), err);
  }
}

async function exportCsv() {
  try {
    const r = await api.budgetExportCsv();
    if (r) flash(`Exported ${r.count} budget${r.count === 1 ? "" : "s"} to ${r.filePath}`);
  } catch (err) {
    showError($("#budgetError"), err);
  }
}

export function initBudget() {
  $("#pictureYear").addEventListener("change", (e) => { year = Number(e.target.value); loadBudget(); });
  $("#budgetNewProject").addEventListener("click", () => data && openProject());
  $("#budgetAddExpense").addEventListener("click", () => data && openExpense());
  $("#budgetExport").addEventListener("click", exportCsv);
  $("#projectForm").area.addEventListener("change", areaChanged);
  $("#projectForm").year.addEventListener("input", areaChanged);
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
