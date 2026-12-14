// Budget vs actual per project, entered by hand and kept on this computer in userData/budgets.json
// (not in the CRM, not shared). Rules are in lib/budget.js.
const { app, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { CATEGORIES, cleanProject, cleanExpense, summarize, budgetCsv } = require("../lib/budget");

const file = () => path.join(app.getPath("userData"), "budgets.json");

function load() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    return { projects: Array.isArray(data.projects) ? data.projects : [], expenses: Array.isArray(data.expenses) ? data.expenses : [] };
  } catch (e) {
    if (e.code === "ENOENT") return { projects: [], expenses: [] };
    // Never overwrite a file we couldn't read: the user's entries would be lost.
    throw new Error(`Can't read the saved budgets (${file()}): ${e.message}`);
  }
}

/** Written to a temporary file first, so a crash mid-write can't leave half a file. */
function save(store) {
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...store }, null, 2));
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
    file: file(),
  };
}

function saveProject(input) {
  const store = load();
  const i = input?.id ? store.projects.findIndex((p) => p.id === input.id) : -1;
  if (input?.id && i < 0) throw new Error("That project no longer exists.");
  const project = cleanProject(input, i >= 0 ? store.projects[i] : null);
  if (store.projects.some((p) => p.id !== project.id && p.name.toLowerCase() === project.name.toLowerCase())) {
    throw new Error(`There is already a project called "${project.name}".`);
  }
  if (i >= 0) store.projects[i] = project; else store.projects.push(project);
  save(store);
  return list();
}

/** Deletes a project and its expenses. */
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
  if (!store.projects.length) throw new Error("No projects to export yet.");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `budget-vs-actual-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, budgetCsv(store));
  return { filePath, count: store.projects.length };
}

module.exports = { list, saveProject, deleteProject, saveExpense, deleteExpense, exportCsv };
