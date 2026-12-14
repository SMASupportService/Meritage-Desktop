import { describe, it, expect } from "vitest";
import { parseAmount, cleanProject, cleanExpense, summarize, budgetCsv } from "../budget.js";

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
    expect(() => cleanProject({ name: " " })).toThrow("A project needs a name.");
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
    expect(() => cleanExpense({ ...ok, projectId: "nope" }, ids)).toThrow(/project/);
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

describe("budgetCsv", () => {
  it("writes a line per category and a total per project, with formula text made safe", () => {
    const csv = budgetCsv({
      projects: [{ id: "a", name: "=HYPERLINK(1)", client: "Acme, Inc.", budgets: [{ category: "Travel", amount: 1000 }] }],
      expenses: [{ id: "1", projectId: "a", date: "2026-11-01", category: "Travel", amount: 250 }],
    });
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Project,Client,Category,Budget,Actual,Remaining,Used %,Expenses");
    expect(lines[1]).toBe(`'=HYPERLINK(1),"Acme, Inc.",Travel,1000,250,750,25,1`);
    expect(lines[2]).toBe(`'=HYPERLINK(1),"Acme, Inc.",Total,1000,250,750,25,1`);
  });
});
