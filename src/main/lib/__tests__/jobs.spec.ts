import { describe, it, expect } from "vitest";
import { buildJob, num } from "../jobs.js";

describe("num", () => {
  it("treats empty as unset and clamps to whole, non-negative numbers", () => {
    expect(num("")).toBeNull();
    expect(num(undefined)).toBeNull();
    expect(num("2.7")).toBe("2");
    expect(num("-5")).toBe("0");
  });
});

describe("buildJob", () => {
  it("builds a search with only the options that were filled in", () => {
    expect(buildJob("search", { location: " texas ", trades: "1750", details: true, maxPages: "", delay: "3" }))
      .toEqual(["bluebook-search.mjs", "--location", "texas", "--trades", "1750", "--details", "--delay", "3"]);
  });

  it("requires location and trades for a search", () => {
    expect(() => buildJob("search", { location: "texas", trades: " " })).toThrow("Location and trades");
  });

  it("runs the agent script for the agent job", () => {
    expect(buildJob("agent", { recheck: true, limit: "5", concurrency: "" }))
      .toEqual(["bluebook-agent.mjs", "--recheck", "--limit", "5"]);
  });

  it("refuses unknown jobs", () => {
    expect(() => buildJob("rm -rf", {})).toThrow('Unknown job "rm -rf"');
  });
});
