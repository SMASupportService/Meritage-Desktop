import { describe, it, expect } from "vitest";
import { connectorState, listPrompt, cleanList, firstSearches, splitSearch, makeSearch, readPrompt, cleanBatch, gmailDay, idTime, gmailLink, parseSender, inboxQuery, gmailQuery, firmFromDomain, resultsCsv, nameFromEmail, crmContacts, crmContactsCsv, GMAIL_READ_TOOLS, BATCH_SCHEMA, LIST_SCHEMA, TERM_GROUPS, SEARCH_TERMS } from "../emailScan.js";

describe("connectorState", () => {
  it("reads the Gmail line of `claude mcp list`", () => {
    const list = (line: string) => `Checking MCP server health…\n\nclaude.ai Drive: https://x - ✔ Connected\n${line}\n`;
    expect(connectorState(list("claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected"))).toBe("connected");
    expect(connectorState(list("claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ! Needs authentication"))).toBe("needs-auth");
    expect(connectorState(list("claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✘ Failed to connect"))).toBe("failed");
    expect(connectorState(list(""))).toBe("missing");
    expect(connectorState(null)).toBe("missing");
  });
});

describe("search", () => {
  it("quotes phrases and leaves deal shorthand as words", () => {
    const q = gmailQuery();
    expect(q).toContain('"private equity"');
    expect(q).toContain('"PE firm"');
    expect(q).toMatch(/ OR CIM OR /);
    expect(q).toMatch(/ OR EBITDA$/);
    expect(inboxQuery()).toMatch(/^in:inbox \(.*\)$/);
    expect(inboxQuery({ after: "2026/11/01", before: "2026/12/01" })).toMatch(/\) after:2026\/11\/01 before:2026\/12\/01$/);
  });
});

describe("listing", () => {
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day).getTime();

  it("searches the terms in groups of at most 12 (longer OR lists break Gmail's search)", () => {
    expect(TERM_GROUPS.flat()).toEqual(SEARCH_TERMS);
    expect(Math.max(...TERM_GROUPS.map((g: string[]) => g.length))).toBeLessThanOrEqual(12);
    const first = firstSearches(d(2026, 12, 12));
    expect(first).toHaveLength(TERM_GROUPS.length);
    expect(first[0].key).toBe("1:2004/01/01-2026/12/12");
    expect(first[0].query).toBe(inboxQuery({ after: "2004/01/01", before: "2026/12/12", terms: TERM_GROUPS[0] }));
  });

  it("splits a full search into date halves, but not a single day", () => {
    const q = makeSearch(1, d(2026, 11, 12), d(2026, 12, 12));
    expect(splitSearch(q).map((x: any) => x.key)).toEqual(["2:2026/11/27-2026/12/12", "2:2026/11/12-2026/11/27"]);
    expect(splitSearch(makeSearch(0, d(2026, 3, 5), d(2026, 3, 6)))).toBeNull();
  });

  it("asks for ids only, for every search", () => {
    expect(GMAIL_READ_TOOLS.every((t: string) => /__(search_threads|get_thread)$/.test(t))).toBe(true);
    const qs = firstSearches(d(2026, 12, 12));
    const p = listPrompt(qs);
    expect(p).toContain("THREAD_VIEW_IDS_ONLY");
    expect(p).toContain("pageSize 50");
    for (const q of qs) expect(p).toContain(`key ${q.key}: ${q.query}`);
    expect(LIST_SCHEMA.required).toEqual(["searches"]);
  });

  it("collects ids once, splits full searches, notes full single days and missing searches", () => {
    const qs = [makeSearch(0, d(2026, 11, 12), d(2026, 12, 12)), makeSearch(0, d(2026, 3, 5), d(2026, 3, 6)), makeSearch(1, d(2026, 1, 1), d(2026, 1, 31))];
    const full = Array.from({ length: 50 }, (_, i) => (0x1a0000000000 + i).toString(16));
    const r = cleanList({ searches: [{ key: qs[0].key, ids: full }, { key: qs[1].key, ids: [...full.slice(0, 49), "bad id"] }] }, qs);
    expect(r.ids).toHaveLength(50);
    expect(r.split.map((x: any) => x.key)).toEqual(splitSearch(qs[0]).map((x: any) => x.key));
    expect(r.fullDays).toEqual(["2026/03/05"]);
    expect(r.missing.map((x: any) => x.key)).toEqual([qs[2].key]);
    expect(cleanList(null, qs).missing).toHaveLength(3);
  });
});

describe("readPrompt", () => {
  it("names the threads to read and asks for every field", () => {
    const p = readPrompt(["1a265f72cdeb0dc8", "1a15440f26f4d4a9"]);
    expect(p).toContain("1a265f72cdeb0dc8, 1a15440f26f4d4a9");
    expect(p).toContain("PLAIN_TEXT");
    expect(BATCH_SCHEMA.required).toEqual(["account", "threads"]);
  });
});

describe("cleanBatch", () => {
  const thread = (id: string, match: string, extra = {}) => ({
    id, match, date: "2026-03-02T10:00:00Z", fromName: "Jo Lee", fromEmail: "jo@north-ridge-capital.com",
    firm: null, subject: "Acquisition interest", reason: "A PE firm asks about buying the company.", summary: "Wants a call.", ...extra,
  });

  it("keeps likely and possible outreach with tidy fields and a link", () => {
    const seen = new Set<string>();
    const page = cleanBatch({
      account: "Me@Firm.com",
      threads: [thread("aaaaaaaa1", "likely"), thread("aaaaaaaa2", "no"), thread("aaaaaaaa3", "possible", { fromEmail: "Ann B <ANN@x.vc>", fromName: null })],
    }, seen);
    expect(page.fresh).toBe(3);
    expect(page.account).toBe("me@firm.com");
    expect(page.rows.map((r: any) => r.uid)).toEqual(["aaaaaaaa1", "aaaaaaaa3"]);
    expect(page.rows[0]).toMatchObject({ firm: "North Ridge Capital", level: "likely", date: "2026-03-02T10:00:00.000Z", snippet: "Wants a call.",
      reasons: ["A PE firm asks about buying the company."], link: "https://mail.google.com/mail/?authuser=me%40firm.com#all/aaaaaaaa1" });
    expect(page.rows[1]).toMatchObject({ fromName: "Ann B", fromEmail: "ann@x.vc" });
  });

  it("skips bad and repeated ids", () => {
    const seen = new Set<string>(["aaaaaaaa1"]);
    const page = cleanBatch({ account: null, threads: [thread("aaaaaaaa1", "likely"), thread("bad id!", "likely")] }, seen, "me@firm.com");
    expect(page.rows).toEqual([]);
    expect(page.fresh).toBe(0);
    expect(page.account).toBe("me@firm.com");
  });

  it("copes with a missing or broken answer", () => {
    expect(cleanBatch(null)).toEqual({ rows: [], account: null, fresh: 0 });
    const r = cleanBatch({ threads: [thread("aaaaaaaa9", "likely", { date: "not a date" }), thread("1a265f72cdeb0dc8", "possible", { date: null })] });
    expect(r.rows[0].date).toBeNull();
    expect(r.rows[0].link).toBe("https://mail.google.com/mail/#all/aaaaaaaa9");
    expect(r.rows[1].date).toBe("2026-12-11T16:37:07.422Z"); // from the id
  });
});

describe("helpers", () => {
  it("idTime and gmailDay", () => {
    expect(new Date(idTime("1a265f72cdeb0dc8")!).toISOString()).toBe("2026-12-11T16:37:07.422Z");
    expect(idTime("not-hex")).toBeNull();
    expect(gmailDay(new Date(2026, 0, 9, 15).getTime())).toBe("2026/01/09");
  });
  it("gmailLink only uses a real address", () => {
    expect(gmailLink("abc", "not an email")).toBe("https://mail.google.com/mail/#all/abc");
  });
  it("parseSender splits name and address", () => {
    expect(parseSender('"Jo Lee" <Jo@X.com>')).toEqual({ name: "Jo Lee", email: "jo@x.com" });
    expect(parseSender("jo@x.com")).toEqual({ name: "", email: "jo@x.com" });
  });
  it("firmFromDomain names the firm, not free mail", () => {
    expect(firmFromDomain("a@mail.blue-oak.com")).toBe("Blue Oak");
    expect(firmFromDomain("a@gmail.com")).toBe("");
  });
  it("resultsCsv quotes cells and defuses formulas", () => {
    const csv = resultsCsv([{ date: "2026-01-01", level: "likely", fromName: "=cmd", fromEmail: "a@b.com", firm: "A, B", subject: 'Say "hi"', reasons: ["x", "y"], snippet: "", link: "https://l" }]);
    const [head, line] = csv.trim().split("\r\n");
    expect(head).toBe("Date,Match,From,Email,Firm,Phone,Contact type,Subject,Why,Summary,Gmail link");
    expect(line).toBe(`2026-01-01,likely,'=cmd,a@b.com,"A, B",,,"Say ""hi""",x; y,,https://l`);
  });
});

describe("contacts for the CRM", () => {
  const row = (o) => ({ uid: "t1", date: "2026-03-01T00:00:00Z", fromName: "", fromEmail: "", firm: "", phone: "", contactType: "", subject: "", ...o });

  it("cleanBatch keeps a real phone and a known type only", () => {
    const thread = (o) => ({ id: "abcdef123456", date: null, fromName: "Jo", fromEmail: "jo@x.com", firm: null, subject: "s", match: "likely", reason: "r", summary: null, phone: null, contactType: null, ...o });
    expect(cleanBatch({ account: null, threads: [thread({ phone: "+1 (555) 201-3344", contactType: "Buyer" })] }).rows[0])
      .toMatchObject({ phone: "+1 (555) 201-3344", contactType: "Buyer" });
    expect(cleanBatch({ account: null, threads: [thread({ phone: "ext 12", contactType: "Client" })] }).rows[0])
      .toMatchObject({ phone: "", contactType: "" });
  });

  it("nameFromEmail", () => {
    expect(nameFromEmail("jo.lee@x.com")).toBe("Jo Lee");
    expect(nameFromEmail("info@x.com")).toBe("");
    expect(nameFromEmail("jlee@x.com")).toBe("");
  });

  it("crmContacts: one per sender, newest wins, gaps filled from older threads, CRM match by email", () => {
    const rows = [
      row({ uid: "old", date: "2026-01-01T00:00:00Z", fromName: "Jo Lee", fromEmail: "Jo@Acme.com", firm: "Acme", phone: "555-201-3344", contactType: "Buyer" }),
      row({ uid: "new", date: "2026-02-01T00:00:00Z", fromName: "Jo Lee", fromEmail: "jo@acme.com", firm: "Acme Capital" }),
      row({ uid: "x", fromName: "", fromEmail: "deals@broker.com", contactType: "Referrer" }),
      row({ uid: "y", fromName: "Sam Roe", fromEmail: "sam@roe.com" }),
      row({ uid: "z", fromEmail: "not-an-email" }),
    ];
    const out = crmContacts(rows, [{ id: 7, contact_name: "Sam Roe", email: "SAM@roe.com", contact_type: "Seller" }]);
    expect(out).toHaveLength(3);
    const jo = out.find((c) => c.email === "jo@acme.com");
    expect(jo).toMatchObject({ contact_name: "Jo Lee", company_name: "Acme Capital", phone: "555-201-3344", contact_type: "Buyer", status: "new", inCrm: null });
    expect(jo.threads).toEqual(["new", "old"]);
    expect(out.find((c) => c.email === "deals@broker.com")).toMatchObject({ contact_name: "", status: "incomplete" });
    expect(out.find((c) => c.email === "sam@roe.com")).toMatchObject({ status: "in-crm", inCrm: { id: 7, name: "Sam Roe", type: "Seller" } });
  });

  it("crmContactsCsv uses the CRM's field names", () => {
    const csv = crmContactsCsv([{ contact_name: "Jo Lee", email: "jo@acme.com", phone: "+1 555", company_name: "Acme, Inc", contact_type: "Buyer" }]);
    expect(csv).toBe('contact_name,email,phone,company_name,contact_type\r\nJo Lee,jo@acme.com,+1 555,"Acme, Inc",Buyer\r\n');
  });
});
