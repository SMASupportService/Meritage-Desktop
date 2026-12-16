// Budget vs actual (overhead, marketing, jobs, other), entered by hand and kept on this computer in userData/budgets.json
// (not in the CRM, not shared). Rules are in lib/budget.js.
const { app, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { AREAS, CATEGORIES, checkExpenseYears, totalPicture, cleanProject, cleanExpense, summarize, budgetCsv } = require("../lib/budget");

const file = () => path.join(app.getPath("userData"), "budgets.json");

function load() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    // Budgets saved before areas and years existed were all per job.
    const projects = (Array.isArray(data.projects) ? data.projects : [])
      .map((p) => ({ ...p, area: p.area ?? "job", year: p.year ?? new Date(p.createdAt ?? Date.now()).getFullYear() }));
    return { projects, expenses: Array.isArray(data.expenses) ? data.expenses : [] };
  } catch (e) {
    if (e.code === "ENOENT") return { projects: [], expenses: [] };
    // Never overwrite a file we couldn't read: the user's entries would be lost.
    throw new Error(`Can't read the saved budgets (${file()}): ${e.message}`);
  }
}

/** Written to a temporary file first, so a crash mid-write can't leave half a file. */
function save(store) {
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 2, ...store }, null, 2));
  fs.renameSync(tmp, file());
}

/** Everything the page shows: projects, expenses (newest first), the summary and the category list. */
function list() {
  const store = load();
  const used = new Set([...store.projects.flatMap((p) => p.budgets.map((b) => b.category)), ...store.expenses.map((e) => e.category)]);
  return {
    projects: store.projects,
    expenses: [...store.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    summary: summarize(store),
    categories: [...new Set([...CATEGORIES, ...used])],
    areas: AREAS,
    file: file(),
  };
}

/** The Accounting page's total picture for a year (default: this year). */
const picture = ({ year } = {}) => totalPicture(load(), Number.isInteger(year) ? year : undefined);

function saveProject(input) {
  const store = load();
  const i = input?.id ? store.projects.findIndex((p) => p.id === input.id) : -1;
  if (input?.id && i < 0) throw new Error("That budget no longer exists.");
  const project = cleanProject(input, i >= 0 ? store.projects[i] : null);
  if (store.projects.some((p) => p.id !== project.id && p.area === project.area && p.year === project.year && p.name.toLowerCase() === project.name.toLowerCase())) {
    throw new Error(`There is already a ${project.year} budget called "${project.name}".`);
  }
  checkExpenseYears(project, store.expenses);
  if (i >= 0) store.projects[i] = project; else store.projects.push(project);
  save(store);
  return list();
}

/** Deletes a budget and its expenses. */
function deleteProject(id) {
  const store = load();
  save({ projects: store.projects.filter((p) => p.id !== id), expenses: store.expenses.filter((e) => e.projectId !== id) });
  return list();
}

function saveExpense(input) {
  const store = load();
  const i = input?.id ? store.expenses.findIndex((e) => e.id === input.id) : -1;
  if (input?.id && i < 0) throw new Error("That expense no longer exists.");
  const expense = cleanExpense(input, new Set(store.projects.map((p) => p.id)), i >= 0 ? store.expenses[i] : null);
  checkExpenseYears(store.projects.find((p) => p.id === expense.projectId), [expense]);
  if (i >= 0) store.expenses[i] = expense; else store.expenses.push(expense);
  save(store);
  return list();
}

function deleteExpense(id) {
  const store = load();
  save({ ...store, expenses: store.expenses.filter((e) => e.id !== id) });
  return list();
}

async function exportCsv(win) {
  const store = load();
  if (!store.projects.length) throw new Error("No budgets to export yet.");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `budget-vs-actual-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, budgetCsv(store));
  return { filePath, count: store.projects.length };
}

module.exports = { list, picture, saveProject, deleteProject, saveExpense, deleteExpense, exportCsv };
