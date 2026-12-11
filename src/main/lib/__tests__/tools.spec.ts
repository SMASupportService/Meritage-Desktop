import { describe, it, expect } from "vitest";
import { checkPgPassword, localPgUrl, hasModel } from "../tools.js";

describe("checkPgPassword", () => {
  it("accepts 8-64 safe characters", () => {
    expect(() => checkPgPassword("Secret_1.x")).not.toThrow();
  });

  it("refuses short passwords and characters winget can't pass through", () => {
    expect(() => checkPgPassword("short")).toThrow();
    expect(() => checkPgPassword("has space 123")).toThrow();
    expect(() => checkPgPassword('quote"1234')).toThrow();
    expect(() => checkPgPassword(undefined)).toThrow();
  });
});

describe("localPgUrl", () => {
  it("points at the local bluebook database", () => {
    expect(localPgUrl("Secret_1.x")).toBe("postgres://postgres:Secret_1.x@localhost:5432/bluebook");
  });
});

describe("hasModel", () => {
  it("matches the name with or without the :latest tag", () => {
    expect(hasModel(["qwen3.5:9b"], "qwen3.5:9b")).toBe(true);
    expect(hasModel(["mistral:latest"], "mistral")).toBe(true);
    expect(hasModel(["qwen3.5:4b"], "qwen3.5:9b")).toBe(false);
    expect(hasModel(null, "qwen3.5:9b")).toBe(false);
  });
});
