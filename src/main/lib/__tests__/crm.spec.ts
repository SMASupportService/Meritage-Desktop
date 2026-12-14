import { describe, it, expect } from "vitest";
import { CONTACT_STATUSES, POSITION_GROUPS, tagNames, apiBase, apiError, changedFields, parseTags, searchContacts, mergeContacts, crmEnvironments, defaultCrmEnvironment, newContactFields } from "../crm.js";
import { CRM_ENVIRONMENTS } from "../../config.js";

describe("apiBase", () => {
  it("adds https and /api/v1, drops trailing slashes", () => {
    expect(apiBase("api.orchard-crm.com")).toBe("https://api.orchard-crm.com/api/v1");
    expect(apiBase("https://api.orchard-crm.com/")).toBe("https://api.orchard-crm.com/api/v1");
    expect(apiBase("https://api.orchard-crm.com/api/v1/")).toBe("https://api.orchard-crm.com/api/v1");
  });

  it("allows plain http only for this computer", () => {
    expect(apiBase("http://localhost:8000")).toBe("http://localhost:8000/api/v1");
    expect(() => apiBase("http://api.orchard-crm.com")).toThrow(/https/);
  });

  it("rejects an empty or invalid address", () => {
    expect(() => apiBase("")).toThrow(/CRM address/);
    expect(() => apiBase("https://")).toThrow(/not a web address/);
  });
});

describe("apiError", () => {
  it("explains the common failures", () => {
    expect(apiError(401, {})).toMatch(/sign in again/i);
    expect(apiError(403, { message: "You don't have permission to edit contacts." })).toBe("You don't have permission to edit contacts.");
    expect(apiError(422, { data: { email: ["The email field must be a valid email address."] } })).toBe("The email field must be a valid email address.");
    expect(apiError(429, null)).toMatch(/too many/i);
    expect(apiError(500, null)).toMatch(/500/);
  });
});

describe("changedFields", () => {
  const original = {
    id: 1, contact_name: "Ann Lee", email: "ann@x.com", phone: null, contact_type: null,
    tags: ["Buyers", "CPA"], details: { overview: "Met in May" },
  };

  it("returns only what changed, empty text as null", () => {
    expect(changedFields(original, { contact_name: "Ann Lee", email: " ann@x.com ", phone: "" })).toEqual({});
    expect(changedFields(original, { contact_type: "Buyer", email: "" })).toEqual({ contact_type: "Buyer", email: null });
  });

  it("compares tags as a set, ignoring case and order", () => {
    expect(changedFields(original, { tags: ["cpa", "buyers"] })).toEqual({});
    expect(changedFields(original, { tags: ["CPA"] })).toEqual({ tags: ["CPA"] });
  });

  it("reads fields kept only in the full record (overview)", () => {
    expect(changedFields(original, { overview: "Met in May" })).toEqual({});
    expect(changedFields(original, { overview: "Met in June" })).toEqual({ overview: "Met in June" });
  });

  it("ignores fields the desktop may not change", () => {
    expect(changedFields(original, { id: 2, source: "GHL" })).toEqual({});
  });
});

describe("parseTags", () => {
  it("splits on commas, trims, drops blanks and case duplicates", () => {
    expect(parseTags("Buyers, CPA ,buyers,, ")).toEqual(["Buyers", "CPA"]);
    expect(parseTags("")).toEqual([]);
  });
});

describe("searchContacts", () => {
  const list = [
    { id: 1, contact_name: "Ann Lee", email: "ann@acme.com", contact_type: "Buyer", tags: ["CPA"] },
    { id: 2, contact_name: "Bob Ray", company_name: "Acme Inc", contact_type: null, tags: [] },
  ];

  it("matches every word across fields and tags", () => {
    expect(searchContacts(list, "acme").map((c) => c.id)).toEqual([1, 2]);
    expect(searchContacts(list, "ann cpa").map((c) => c.id)).toEqual([1]);
  });

  it("filters by type, or by no type", () => {
    expect(searchContacts(list, "", "Buyer").map((c) => c.id)).toEqual([1]);
    expect(searchContacts(list, "", "none").map((c) => c.id)).toEqual([2]);
  });
});

describe("mergeContacts", () => {
  it("updates, adds, drops archived, and sorts by name", () => {
    const list = [{ id: 1, contact_name: "Zed" }, { id: 2, contact_name: "Amy" }];
    const merged = mergeContacts(list, [
      { id: 1, contact_name: "Ben" },
      { id: 2, contact_name: "Amy", archived_at: "2026-12-01T00:00:00Z" },
      { id: 3, contact_name: "Cal" },
    ]);
    expect(merged.map((c) => [c.id, c.contact_name])).toEqual([[1, "Ben"], [3, "Cal"]]);
  });
});

describe("crmEnvironments", () => {
  it("has live, staging and development with their API addresses", () => {
    expect(crmEnvironments(CRM_ENVIRONMENTS, {}).map((e) => [e.id, e.baseUrl])).toEqual([
      ["live", "https://api.orchard-crm.com/api/v1"],
      ["staging", "https://staging.api.orchard-crm.com/api/v1"],
      ["development", "http://localhost:8000/api/v1"],
    ]);
  });

  it("takes an address from its environment variable", () => {
    const envs = crmEnvironments(CRM_ENVIRONMENTS, { CRM_DEVELOPMENT_URL: "http://127.0.0.1:8080", CRM_STAGING_URL: "staging2.example.com" });
    expect(envs.find((e) => e.id === "development").baseUrl).toBe("http://127.0.0.1:8080/api/v1");
    expect(envs.find((e) => e.id === "staging").baseUrl).toBe("https://staging2.example.com/api/v1");
  });

  it("refuses plain http for anything but this computer", () => {
    expect(() => crmEnvironments(CRM_ENVIRONMENTS, { CRM_LIVE_URL: "http://api.orchard-crm.com" })).toThrow(/https/);
  });
});

describe("defaultCrmEnvironment", () => {
  const envs = crmEnvironments(CRM_ENVIRONMENTS, {});

  it("uses CRM_ENV when it names an environment", () => {
    expect(defaultCrmEnvironment(envs, { CRM_ENV: "Staging" }, true)).toBe("staging");
  });

  it("is development while developing and live in the installed app", () => {
    expect(defaultCrmEnvironment(envs, {}, false)).toBe("development");
    expect(defaultCrmEnvironment(envs, {}, true)).toBe("live");
  });

  it("rejects an unknown CRM_ENV", () => {
    expect(() => defaultCrmEnvironment(envs, { CRM_ENV: "prod" }, true)).toThrow(/live, staging, development/);
  });
});

describe("apiError on sign-in", () => {
  it("shows the CRM's wrong-password message instead of 'sign-in has ended'", () => {
    expect(apiError(401, { message: "Invalid email or password" }, { signedIn: false })).toBe("Invalid email or password");
    expect(apiError(401, null, { signedIn: false })).toBe("Wrong email or password.");
    expect(apiError(401, { message: "Unauthenticated." })).toMatch(/Sign in again/);
  });
});

describe("tagNames", () => {
  it("lists each tag once, case-insensitively, sorted", () => {
    const list = [{ tags: ["Seller", "aec investor"] }, { tags: ["seller", " AEC (Industry) ", ""] }, { tags: null }, {}];
    expect(tagNames(list)).toEqual(["AEC (Industry)", "aec investor", "Seller"]);
  });
});

describe("option lists", () => {
  it("match the CRM's form", () => {
    expect(CONTACT_STATUSES).toEqual(["Active", "Inactive", "Prospect"]);
    expect(POSITION_GROUPS[0]).toEqual({ label: "Company Lead", positions: ["Main Contact"] });
    expect(POSITION_GROUPS.flatMap((g) => g.positions)).toHaveLength(41);
  });
});

describe("newContactFields", () => {
  it("keeps the allowed fields, trimmed, and adds tags", () => {
    expect(newContactFields({ contact_name: " Jo Lee ", email: "Jo@Acme.com ", phone: "", company_name: "Acme", contact_type: "Buyer", status: "x", id: 9 }, ["PE outreach"]))
      .toEqual({ contact_name: "Jo Lee", email: "jo@acme.com", company_name: "Acme", contact_type: "Buyer", tags: ["PE outreach"] });
  });
  it("drops an unknown type", () => {
    expect(newContactFields({ contact_name: "Jo", contact_type: "Investor" })).toEqual({ contact_name: "Jo" });
  });
  it("needs a name and a real email", () => {
    expect(() => newContactFields({ email: "jo@acme.com" })).toThrow(/name is needed to add jo@acme.com/);
    expect(() => newContactFields({ contact_name: "Jo", email: "nope" })).toThrow(/not an email/);
  });
});
