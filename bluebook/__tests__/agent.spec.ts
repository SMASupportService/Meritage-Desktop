import { describe, it, expect } from "vitest";
import { clean, formatResults, parseDuckDuckGo, parseBrave } from "../bluebook-agent.ts";

const finding = (over = {}) => ({ website: "acme.com", emails: [], confidence: "high", sources: [], notes: "", ...over }) as Parameters<typeof clean>[0];

describe("clean", () => {
  it("keeps a confident website and well-formed, de-duplicated emails", () => {
    expect(clean(finding({ emails: [" Info@Acme.com", "info@acme.com", "not-an-email"] })))
      .toEqual({ website: "https://acme.com/", emails: ["info@acme.com"] });
  });

  it("drops everything when confidence is low", () => {
    expect(clean(finding({ confidence: "low", emails: ["info@acme.com"] }))).toEqual({ website: null, emails: [] });
  });

  it("never saves a Blue Book page as the website", () => {
    expect(clean(finding({ website: "https://www.thebluebook.com/iProView/123" })).website).toBeNull();
  });
});

describe("formatResults", () => {
  it("numbers at most five results", () => {
    const r = Array.from({ length: 7 }, (_, i) => ({ title: `T${i}`, url: `https://x${i}.com`, snippet: "a  b" }));
    const text = formatResults(r);
    expect(text).toContain("5. T4");
    expect(text).not.toContain("6. T5");
    expect(text).toContain("a b");
    expect(formatResults([])).toBe("No results.");
  });
});

describe("parseDuckDuckGo", () => {
  it("reads result links, unwraps DuckDuckGo's redirect and skips ads", () => {
    const html = `<table>
      <tr><td><a class='result-link' href="//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.com%2Fcontact&rut=1">Contact Acme</a></td></tr>
      <tr><td class='result-snippet'>Call us</td></tr>
      <tr><td><a class='result-link' href="https://duckduckgo.com/y.js?ad=1">Ad</a></td></tr>
    </table>`;
    expect(parseDuckDuckGo(html)).toEqual([{ title: "Contact Acme", url: "https://acme.com/contact", snippet: "Call us" }]);
  });

  it("returns null for a block page, but [] for a real no-results page", () => {
    expect(parseDuckDuckGo("<html><body><form></form></body></html>")).toBeNull();
    expect(parseDuckDuckGo("<html><body>No results.</body></html>")).toEqual([]);
  });
});

describe("parseBrave", () => {
  it("reads web results and skips Brave's own links", () => {
    const html = `
      <div class="snippet" data-type="web"><a href="https://acme.com/"><div class="search-snippet-title">Acme</div></a>
        <div class="generic-snippet">Roofing in Dallas</div></div>
      <div class="snippet" data-type="web"><a href="https://search.brave.com/x">Brave</a></div>`;
    expect(parseBrave(html)).toEqual([{ title: "Acme", url: "https://acme.com/", snippet: "Roofing in Dallas" }]);
  });

  it("returns null when there are no results (a captcha page)", () => {
    expect(parseBrave("<title>Brave Search captcha</title>")).toBeNull();
  });
});
