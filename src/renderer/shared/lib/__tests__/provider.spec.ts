import { describe, it, expect } from "vitest";
import { agentDescription, costQuestion } from "../provider.js";

describe("costQuestion", () => {
  it("asks only for the paid Claude API", () => {
    expect(costQuestion("claude-code", "")).toBeNull();
    expect(costQuestion("qwen", "")).toBeNull();
    expect(costQuestion("claude", "5")).toContain("costs money");
  });

  it("warns when no limit is set", () => {
    expect(costQuestion("claude", "")).toContain("every remaining company");
    expect(costQuestion("claude", "5")).not.toContain("every remaining company");
  });
});

describe("agentDescription", () => {
  it("marks only the paid API as a warning", () => {
    expect(agentDescription("claude").warn).toBe(true);
    expect(agentDescription("claude-code").warn).toBe(false);
    expect(agentDescription("qwen").note).toContain("Free");
  });
});
