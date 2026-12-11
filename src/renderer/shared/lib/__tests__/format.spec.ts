import { describe, it, expect } from "vitest";
import { shortUrl, pageLabel, jobExitText } from "../format.js";

describe("shortUrl", () => {
  it("drops the scheme, www. and trailing slash", () => {
    expect(shortUrl("https://www.example.com/")).toBe("example.com");
    expect(shortUrl("http://example.com/contact")).toBe("example.com/contact");
  });
});

describe("pageLabel", () => {
  it("shows the range and total", () => {
    expect(pageLabel(200, 50, 250)).toBe("201–250 of 250");
    expect(pageLabel(0, 0, 0)).toBe("No companies match.");
  });
});

describe("jobExitText", () => {
  it("says finished, stopped or the exit code", () => {
    expect(jobExitText("search", 0, null)).toMatchObject({ ok: true, text: "\n✓ search finished\n\n" });
    expect(jobExitText("search", null, "SIGTERM").text).toContain("stopped");
    expect(jobExitText("search", 2, null).text).toContain("exited with code 2");
  });
});
