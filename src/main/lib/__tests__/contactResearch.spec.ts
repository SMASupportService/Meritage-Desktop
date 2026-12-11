import { describe, it, expect } from "vitest";
import {
  missingInfo, researchCandidates, typeFromHistory, researchPrompt, suggestionsFrom,
  parseClaudeReply, sameContact, cleanApproval, RESULT_SCHEMA,
} from "../contactResearch.js";

const full = { id: 1, contact_name: "Ann", email: "ann@x.com", phone: "555 123 4567", company_name: "X Co", contact_type: "Seller" };

describe("missingInfo", () => {
  it("treats an invalid email and N/A phone as missing", () => {
    expect(missingInfo({ email: "stevens", phone: "N/A" })).toEqual({ email: true, phone: true });
    expect(missingInfo(full)).toEqual({ email: false, phone: false });
  });
});

describe("researchCandidates", () => {
  const noCompany = { id: 2, contact_name: "Bo", email: "", phone: "" };
  const missing = { id: 3, contact_name: "Cy", email: "", phone: "1", company_name: "Y" };
  it("researches missing info only with a company", () => {
    const r = researchCandidates([full, noCompany, missing], { fillMissing: true, fixTypes: false });
    expect(r.map((x) => x.contact.id)).toEqual([3]);
    expect(r[0].needs).toEqual({ email: true, phone: true, type: false });
  });
  it("checks every type when asked, up to the limit", () => {
    const r = researchCandidates([full, missing, { ...full, id: 4 }], { fillMissing: false, fixTypes: true, limit: 2 });
    expect(r.map((x) => x.contact.id)).toEqual([1, 3]);
  });
  it("skips the ids it is given (already edited in the CRM)", () => {
    const r = researchCandidates([full, missing], { fillMissing: true, fixTypes: true, skip: new Set([1]) });
    expect(r.map((x) => x.contact.id)).toEqual([3]);
  });
  it("skips contacts without a name or a company", () => {
    const noName = { ...missing, id: 5, contact_name: " " };
    const r = researchCandidates([noName, noCompany, missing], { fillMissing: true, fixTypes: true });
    expect(r.map((x) => x.contact.id)).toEqual([3]);
  });
});

describe("typeFromHistory", () => {
  it("names one clear role, and nothing when mixed or empty", () => {
    expect(typeFromHistory({ deal_contact: [{}], opportunity_contact: [] })?.type).toBe("Seller");
    expect(typeFromHistory({ target_buyer: [{}, {}] })).toEqual({ type: "Buyer", reason: "Deal history: a target buyer on 2 deals." });
    expect(typeFromHistory({ referrer: [{}] })?.type).toBe("Referrer");
    expect(typeFromHistory({ referrer: [{}], target_buyer: [{}] })).toBeNull();
    expect(typeFromHistory(null)).toBeNull();
  });
});

describe("researchPrompt", () => {
  it("includes the contact, notes, history and only the asked tasks", () => {
    const p = researchPrompt({ ...full, details: { overview: "Owner of a machine shop" } },
      { deal_contact: [{ name: "Project Meridian", status: "Open" }] }, { email: true, phone: false, type: true });
    expect(p).toContain("Company: X Co");
    expect(p).toContain("Owner of a machine shop");
    expect(p).toContain("Contact on deal Project Meridian, status Open");
    expect(p).toContain("business email");
    expect(p).not.toContain("phone number.");
    expect(researchPrompt(full, null, { email: false, phone: false, type: true })).toContain("not available");
  });
});

describe("suggestionsFrom", () => {
  const needs = { email: true, phone: true, type: true };
  it("keeps valid, changed values that were asked for", () => {
    const c = { ...full, email: "stevens", phone: "", contact_type: "Client" };
    const s = suggestionsFrom(c, needs, { email: "Ann@X.com", email_source: "https://x.com/team", phone: "(555) 010-2000", contact_type: "Buyer", type_reason: "PE firm", confidence: "high" });
    expect(s.map((x) => [x.field, x.suggested])).toEqual([["email", "ann@x.com"], ["phone", "(555) 010-2000"], ["contact_type", "Buyer"]]);
    expect(s[0].source).toBe("https://x.com/team");
  });
  it("drops invalid or unchanged values and ones not asked for", () => {
    expect(suggestionsFrom(full, needs, { email: "nope", phone: "12", contact_type: "Seller", confidence: "low" })).toEqual([]);
    expect(suggestionsFrom({ ...full, email: "" }, { email: false, phone: false, type: false }, { email: "a@b.co" })).toEqual([]);
  });
  it("falls back to the deal-history type", () => {
    const s = suggestionsFrom(full, { email: false, phone: false, type: true }, null, { type: "Buyer", reason: "r" });
    expect(s).toEqual([{ field: "contact_type", current: "Seller", suggested: "Buyer", reason: "r", source: "" }]);
  });
});

describe("parseClaudeReply", () => {
  it("reads the structured answer", () => {
    const out = `noise\n${JSON.stringify({ structured_output: { email: null, phone: null, contact_type: "Seller", confidence: "medium" } })}`;
    expect(parseClaudeReply(out, "", 0)).toEqual({ ok: true, value: { email: null, phone: null, contact_type: "Seller", confidence: "medium" } });
  });
  it("stops the run when not signed in or out of usage", () => {
    expect(parseClaudeReply("", "Please run /login", 1)).toMatchObject({ ok: false, fatal: true });
    expect(parseClaudeReply(JSON.stringify({ is_error: true, api_error_status: 429, result: "limit" }), "", 1)).toMatchObject({ ok: false, fatal: true });
    expect(parseClaudeReply(JSON.stringify({ is_error: true, result: "oops" }), "", 1)).toMatchObject({ ok: false, fatal: false });
  });
});

describe("sameContact", () => {
  it("matches by email, or by name and company", () => {
    expect(sameContact(full, { email: "ANN@x.com " })).toBe(true);
    expect(sameContact({ contact_name: "Jo  Lee", company_name: "Z" }, { contact_name: "jo lee", company_name: "z" })).toBe(true);
    expect(sameContact({ contact_name: "Jo Lee", company_name: "Z" }, { contact_name: "Jo Lee", company_name: "Q" })).toBe(false);
    expect(sameContact({ contact_name: "" }, { contact_name: "" })).toBe(false);
  });
});

describe("cleanApproval", () => {
  it("keeps the agent's fields and refuses others or bad values", () => {
    expect(cleanApproval({ email: " a@b.co ", phone: "", contact_type: "Buyer" })).toEqual({ email: "a@b.co", contact_type: "Buyer" });
    expect(() => cleanApproval({ status: "Active" })).toThrow(/can't change/);
    expect(() => cleanApproval({ contact_type: "Client" })).toThrow();
    expect(() => cleanApproval({ email: "x" })).toThrow();
  });
});

describe("RESULT_SCHEMA", () => {
  it("has no $schema line (Claude Code rejects the 2020-12 reference)", () => {
    expect(RESULT_SCHEMA).not.toHaveProperty("$schema");
  });
});
