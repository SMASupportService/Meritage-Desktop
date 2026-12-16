import { describe, it, expect } from "vitest";
import { totalPicture, checkExpenseYears, parseAmount, cleanProject, cleanExpense, summarize, budgetCsv } from "../budget.js";

describe("parseAmount", () => {
  it("reads money as people type it", () => {
    expect(parseAmount("$12,500.50")).toBe(12500.5);
    expect(parseAmount(" 300 ")).toBe(300);
    expect(parseAmount("-40")).toBe(-40);
    expect(parseAmount("(40.00)")).toBe(-40);
    expect(parseAmount(19.999)).toBe(20);
  });

  it("is null for empty or non-numbers", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount("12a")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
    expect(parseAmount(NaN)).toBeNull();
  });
});

describe("cleanProject", () => {
  it("needs a name, trims text, skips empty rows and merges repeated categories", () => {
    const p = cleanProject({ name: "  Project  Atlas ", client: " Acme ", budgets: [
      { category: "Travel", amount: "1,000" }, { category: "", amount: "" }, { category: "travel", amount: 500 }, { category: "", amount: "200" },
    ] });
    expect(p.name).toBe("Project Atlas");
    expect(p.client).toBe("Acme");
    expect(p.budgets).toEqual([{ category: "Travel", amount: 1500 }, { category: "Uncategorized", amount: 200 }]);
    expect(p.id).toMatch(/^prj_/);
    expect(() => cleanProject({ name: " " })).toThrow("A budget needs a name.");
  });

  it("refuses negative or unreadable budgets", () => {
    expect(() => cleanProject({ name: "X", budgets: [{ category: "Travel", amount: "-5" }] })).toThrow(/Travel/);
    expect(() => cleanProject({ name: "X", budgets: [{ category: "Travel", amount: "" }] })).toThrow(/Travel/);
  });

  it("keeps the id and created date when editing", () => {
    const first = cleanProject({ name: "A" });
    const edited = cleanProject({ name: "B" }, first);
    expect(edited.id).toBe(first.id);
    expect(edited.createdAt).toBe(first.createdAt);
  });
});

describe("cleanExpense", () => {
  const ids = new Set(["prj_1"]);
  const ok = { projectId: "prj_1", date: "2026-12-01", category: "Travel", vendor: "Delta", description: "NYC trip", amount: "$420" };

  it("accepts a valid expense", () => {
    expect(cleanExpense(ok, ids)).toMatchObject({ projectId: "prj_1", date: "2026-12-01", category: "Travel", amount: 420 });
    expect(cleanExpense({ ...ok, category: " ", amount: "-20" }, ids)).toMatchObject({ category: "Uncategorized", amount: -20 });
  });

  it("needs a known project, a date and a non-zero amount", () => {
    expect(() => cleanExpense({ ...ok, projectId: "nope" }, ids)).toThrow(/budget/);
    expect(() => cleanExpense({ ...ok, date: "12/01/2026" }, ids)).toThrow(/date/);
    expect(() => cleanExpense({ ...ok, amount: "0" }, ids)).toThrow(/amount/);
    expect(() => cleanExpense({ ...ok, amount: "" }, ids)).toThrow(/amount/);
  });
});

describe("summarize", () => {
  const store = {
    projects: [
      { id: "a", name: "Beta", client: "", budgets: [{ category: "Travel", amount: 1000 }, { category: "Software & data", amount: 500 }] },
      { id: "b", name: "Alpha", client: "Acme", budgets: [] },
    ],
    expenses: [
      { id: "1", projectId: "a", date: "2026-11-01", category: "Travel", amount: 700 },
      { id: "2", projectId: "a", date: "2026-12-02", category: "travel", amount: 400.1 },
      { id: "3", projectId: "a", date: "2026-11-15", category: "Meals & entertainment", amount: 80 },
      { id: "4", projectId: "b", date: "2026-10-01", category: "Other", amount: 50 },
    ],
  };

  it("totals each project and category, sorted by name", () => {
    const { rows, totals } = summarize(store);
    expect(rows.map((r) => r.name)).toEqual(["Alpha", "Beta"]);
    const beta = rows[1];
    expect(beta).toMatchObject({ budget: 1500, actual: 1180.1, remaining: 319.9, over: false, expenseCount: 3, lastExpense: "2026-12-02" });
    expect(beta.used).toBeCloseTo(0.7867, 3);
    expect(beta.categories).toEqual([
      { category: "Travel", budget: 1000, actual: 1100.1, count: 2, remaining: -100.1, over: true },
      { category: "Software & data", budget: 500, actual: 0, count: 0, remaining: 500, over: false },
      { category: "Meals & entertainment", budget: 0, actual: 80, count: 1, unbudgeted: true, remaining: -80, over: true },
    ]);
    expect(rows[0]).toMatchObject({ budget: 0, actual: 50, used: null, over: true });
    expect(totals).toEqual({ budget: 1500, actual: 1230.1, remaining: 269.9, overCount: 1, projects: 2 });
  });

  it("is empty with nothing entered", () => {
    expect(summarize({})).toEqual({ rows: [], totals: { budget: 0, actual: 0, remaining: 0, overCount: 0, projects: 0 } });
  });
});

describe("areas and years", () => {
  it("defaults to a job this year, and checks both", () => {
    expect(cleanProject({ name: "A" })).toMatchObject({ area: "job", year: new Date().getFullYear() });
    expect(cleanProject({ name: "Office", area: "overhead", year: "2026", client: "ignored" })).toMatchObject({ area: "overhead", year: 2026, client: "" });
    expect(() => cleanProject({ name: "A", area: "nope" })).toThrow(/what the budget is for/);
    expect(() => cleanProject({ name: "A", year: "26" })).toThrow(/year/);
  });

  it("keeps yearly budgets to their own year, but lets a job run over years", () => {
    const late = [{ projectId: "x", date: "2027-01-05" }];
    expect(() => checkExpenseYears({ id: "x", name: "Office", area: "overhead", year: 2026 }, late)).toThrow(/2027 budget/);
    expect(() => checkExpenseYears({ id: "x", name: "Atlas", area: "job", year: 2026 }, late)).not.toThrow();
  });
});

describe("totalPicture", () => {
  const b = (id, area, year, amount) => ({ id, name: id, area, year, client: "", budgets: [{ category: "Other", amount }] });
  const x = (projectId, amount) => ({ projectId, date: "2026-05-01", category: "Other", amount });
  const store = {
    projects: [b("Office", "overhead", 2026, 1000), b("Ads", "marketing", 2026, 500), b("Atlas", "job", 2026, 300), b("Beta", "job", 2026, 200), b("Old", "job", 2025, 9999)],
    expenses: [x("Office", 900), x("Ads", 650.5), x("Atlas", 100), x("Beta", 50), x("Old", 9999)],
  };

  it("adds up each area and everything, for that year only", () => {
    const p = totalPicture(store, 2026);
    expect(p.areas.map((a) => [a.label, a.budget, a.actual, a.remaining, a.over])).toEqual([
      ["Overhead", 1000, 900, 100, false], ["Marketing", 500, 650.5, -150.5, true], ["Jobs", 500, 150, 350, false]]);
    expect(p.areas[2].rows.map((r) => r.name)).toEqual(["Atlas", "Beta"]);
    expect(p.totals).toEqual({ budget: 2000, actual: 1700.5, remaining: 299.5, over: false, overCount: 1, budgets: 4 });
    expect(p.years).toContain(2025);
  });

  it("still lists the main areas when nothing is entered, and Other only when used", () => {
    expect(totalPicture({}, 2026).areas.map((a) => a.id)).toEqual(["overhead", "marketing", "job"]);
    expect(totalPicture({ projects: [b("Misc", "other", 2026, 5)], expenses: [] }, 2026).areas.map((a) => a.id)).toContain("other");
  });
});

describe("budgetCsv", () => {
  it("writes a line per category and a total per project, with formula text made safe", () => {
    const csv = budgetCsv({
      projects: [{ id: "a", area: "job", year: 2026, name: "=HYPERLINK(1)", client: "Acme, Inc.", budgets: [{ category: "Travel", amount: 1000 }] }],
      expenses: [{ id: "1", projectId: "a", date: "2026-11-01", category: "Travel", amount: 250 }],
    });
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Year,Area,Name,Client,Category,Budget,Actual,Remaining,Used %,Expenses");
    expect(lines[1]).toBe(`2026,Jobs,'=HYPERLINK(1),"Acme, Inc.",Travel,1000,250,750,25,1`);
    expect(lines[2]).toBe(`2026,Jobs,'=HYPERLINK(1),"Acme, Inc.",Total,1000,250,750,25,1`);
  });
});
