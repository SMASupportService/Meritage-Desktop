import { describe, it, expect } from "vitest";
import { companyQuery, pageOf, csvCell, toCsv, friendlyDbError } from "../companies.js";

describe("companyQuery", () => {
  it("matches text anywhere and passes it as a parameter, never in the SQL", () => {
    const { sql, params } = companyQuery({ text: " o'brien ", filter: "no-email" }, true);
    expect(params).toEqual(["%o'brien%"]);
    expect(sql).not.toContain("o'brien");
    expect(sql).toContain("AND c.emails IS NULL");
    expect(sql).toContain("c.agent_confidence");
  });

  it("ignores an unknown filter and works before the agent columns exist", () => {
    const { sql, params } = companyQuery({ text: "", filter: "; drop table" }, false);
    expect(params).toEqual([""]);
    expect(sql).not.toContain("drop");
    expect(sql).toContain("NULL AS agent_confidence");
  });
});

describe("pageOf", () => {
  it("defaults to 200 rows and caps at 500", () => {
    expect(pageOf({})).toEqual({ limit: 200, offset: 0 });
    expect(pageOf({ limit: 9999, offset: -3 })).toEqual({ limit: 500, offset: 0 });
  });
});

describe("CSV", () => {
  it("quotes cells with commas, quotes or line breaks", () => {
    expect(csvCell('Smith, "Jr"')).toBe('"Smith, ""Jr"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell(12)).toBe("12");
  });

  it("starts with a byte-order mark and uses Windows line endings", () => {
    const csv = toCsv([{ a: 1, b: "x" }], ["a", "b"]);
    expect(csv).toBe("﻿a,b\r\n1,x");
  });
});

describe("friendlyDbError", () => {
  it("explains a missing database or table", () => {
    expect(friendlyDbError(Object.assign(new Error("x"), { code: "3D000" })).message).toContain("Set up database");
    expect(friendlyDbError(Object.assign(new Error("x"), { code: "42P01" })).message).toContain("Set up database");
  });

  it("passes other errors through unchanged", () => {
    const e = Object.assign(new Error("boom"), { code: "XX000" });
    expect(friendlyDbError(e)).toBe(e);
  });
});
