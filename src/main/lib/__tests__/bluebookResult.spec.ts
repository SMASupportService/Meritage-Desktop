import { describe, it, expect } from "vitest";
import { parseResultLine, lastResult, resultCollector, sumMetrics, resultNote } from "../bluebookResult.js";

const line = (o: object) => `BLUEBOOK_RESULT ${JSON.stringify(o)}`;

describe("parseResultLine", () => {
  it("reads the result and keeps the extras", () => {
    expect(parseResultLine(line({ mode: "emails", records_processed: 12, new_records: 0, emails_found: 7, verified_emails: 5, unreachable: 2 })))
      .toEqual({ mode: "emails", records_processed: 12, new_records: 0, emails_found: 7, verified_emails: 5, unreachable: 2 });
  });
  it("cleans the metrics: missing, negative or not numbers become 0", () => {
    expect(parseResultLine(line({ mode: "search", records_processed: "3", emails_found: -1, verified_emails: "x" })))
      .toMatchObject({ records_processed: 3, new_records: 0, emails_found: 0, verified_emails: 0 });
  });
  it("ignores other lines and broken JSON", () => {
    expect(parseResultLine("Done. Found emails for 3 of 4 companies.")).toBeNull();
    expect(parseResultLine("BLUEBOOK_RESULT {not json")).toBeNull();
    expect(parseResultLine("BLUEBOOK_RESULT [1,2]")).toBeNull();
    expect(parseResultLine(undefined)).toBeNull();
  });
  it("tolerates surrounding whitespace and a carriage return", () => {
    expect(parseResultLine(`  ${line({ mode: "agent", records_processed: 1 })}\r`)?.mode).toBe("agent");
  });
});

describe("lastResult", () => {
  it("returns the last result in the output", () => {
    const text = ["noise", line({ mode: "details", records_processed: 1 }), "more", line({ mode: "details", records_processed: 2 }), ""].join("\n");
    expect(lastResult(text)?.records_processed).toBe(2);
    expect(lastResult("nothing here")).toBeNull();
  });
});

describe("resultCollector", () => {
  it("joins a line that arrives in pieces", () => {
    const c = resultCollector();
    const full = `log line\n${line({ mode: "search", records_processed: 40, new_records: 9 })}\n`;
    for (let i = 0; i < full.length; i += 7) c.push(full.slice(i, i + 7));
    expect(c.end()).toMatchObject({ mode: "search", records_processed: 40, new_records: 9 });
  });
  it("reads a last line without a newline, and null when there is none", () => {
    const c = resultCollector();
    c.push(line({ mode: "emails", emails_found: 3 }));
    expect(c.end()?.emails_found).toBe(3);
    expect(resultCollector().end()).toBeNull();
  });
});

describe("sumMetrics", () => {
  it("adds the four metrics, skipping steps without a result", () => {
    expect(sumMetrics([
      { records_processed: 10, new_records: 4, emails_found: 0, verified_emails: 0, mode: "search" },
      null,
      { records_processed: 5, new_records: 0, emails_found: 6, verified_emails: 2, unreachable: 1 },
    ])).toEqual({ records_processed: 15, new_records: 4, emails_found: 6, verified_emails: 2 });
    expect(sumMetrics()).toEqual({ records_processed: 0, new_records: 0, emails_found: 0, verified_emails: 0 });
  });
});

describe("resultNote", () => {
  it("summarises a step", () => {
    expect(resultNote({ mode: "emails", records_processed: 5, new_records: 0, emails_found: 6, verified_emails: 2 })).toBe("5 processed, 6 emails (2 verified)");
    expect(resultNote({ mode: "search", records_processed: 9, new_records: 3, emails_found: 0, verified_emails: 0 })).toBe("9 processed, 3 new");
    expect(resultNote(null)).toBe("");
  });
});
