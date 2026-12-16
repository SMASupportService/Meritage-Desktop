import { describe, it, expect } from "vitest";
import { updateBanner, updateLine } from "../updateText.js";

describe("updateBanner", () => {
  it("shows only when there is something to do", () => {
    expect(updateBanner({ phase: "ready", version: "0.2.2" })).toMatchObject({ action: "Restart now" });
    expect(updateBanner({ phase: "available", version: "0.2.2", current: "0.2.1" })).toMatchObject({ action: "Download" });
    for (const phase of ["off", "idle", "checking", "current", "downloading", "error"]) expect(updateBanner({ phase })).toBeNull();
    expect(updateBanner(null)).toBeNull();
  });
});

describe("updateLine", () => {
  it("mentions a failed check only to someone who asked", () => {
    expect(updateLine({ phase: "error" })).toBe("");
    expect(updateLine({ phase: "error" }, true)).toMatch(/Couldn't check/);
    expect(updateLine({ phase: "downloading", version: "0.2.2", percent: 40 })).toBe("Downloading 0.2.2… 40%");
  });
});
