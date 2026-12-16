import { describe, it, expect } from "vitest";
import { dueForCheck, FOCUS_GAP_MS } from "../updates.js";

describe("dueForCheck", () => {
  it("is due the first time, then only after the gap", () => {
    expect(dueForCheck(null)).toBe(true);
    expect(dueForCheck(1000, 1000 + FOCUS_GAP_MS - 1)).toBe(false);
    expect(dueForCheck(1000, 1000 + FOCUS_GAP_MS)).toBe(true);
  });
});
