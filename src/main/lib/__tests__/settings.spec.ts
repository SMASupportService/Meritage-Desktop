import { describe, it, expect } from "vitest";
import { defaultSettings, applyInput, publicView, scriptEnv, provider } from "../settings.js";

const form = (over = {}) => ({
  databaseUrl: "postgres://x@localhost/bluebook", nodePath: "", agentProvider: "qwen", qwenSearch: "free",
  claudeCodeModel: "sonnet", ollamaHost: "", qwenModel: "", apiKey: "", ollamaApiKey: "", ...over,
});

describe("provider", () => {
  it("keeps known providers and falls back to Claude Code", () => {
    expect(provider("qwen")).toBe("qwen");
    expect(provider("claude")).toBe("claude");
    expect(provider("gpt")).toBe("claude-code");
    expect(provider(undefined)).toBe("claude-code");
  });
});

describe("applyInput", () => {
  it("normalises unknown choices and fills empty fields with defaults", () => {
    const next = applyInput(defaultSettings(), form({ agentProvider: "x", qwenSearch: "x", claudeCodeModel: "gpt" }));
    expect(next.agentProvider).toBe("claude-code");
    expect(next.qwenSearch).toBe("ollama");
    expect(next.claudeCodeModel).toBe("");
    expect(next.ollamaHost).toBe("http://localhost:11434");
    expect(next.qwenModel).toBe("qwen3.5:9b");
  });

  it("keeps a saved key when the field is left empty", () => {
    const next = applyInput({ ...defaultSettings(), apiKey: "saved", ollamaApiKey: "saved2" }, form());
    expect(next.apiKey).toBe("saved");
    expect(next.ollamaApiKey).toBe("saved2");
  });

  it("replaces or removes a key", () => {
    const current = { ...defaultSettings(), apiKey: "old", ollamaApiKey: "old" };
    expect(applyInput(current, form({ apiKey: "new" })).apiKey).toBe("new");
    expect(applyInput(current, form({ apiKey: "new", clearApiKey: true })).apiKey).toBe("");
    expect(applyInput(current, form({ clearOllamaApiKey: true })).ollamaApiKey).toBe("");
  });
});

describe("publicView", () => {
  it("never includes the keys themselves", () => {
    const view = publicView({ ...defaultSettings(), apiKey: "sk-secret", ollamaApiKey: "ol-secret" }, { OLLAMA_API_KEY: "env" });
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(view).toMatchObject({ hasApiKey: true, envApiKey: false, hasOllamaApiKey: true, envOllamaApiKey: true });
  });
});

describe("scriptEnv", () => {
  it("passes the database, provider and model choices to the scripts", () => {
    const env = scriptEnv({ ...defaultSettings(), agentProvider: "qwen", qwenSearch: "free", claudeCodeModel: "haiku" }, { PATH: "p" });
    expect(env).toMatchObject({
      PATH: "p", DATABASE_URL: "postgres://postgres@localhost:5432/bluebook", AGENT_PROVIDER: "qwen",
      QWEN_SEARCH: "free", CLAUDE_CODE_MODEL: "haiku", QWEN_MODEL: "qwen3.5:9b",
    });
  });

  it("adds keys only when saved, so environment keys still apply", () => {
    expect(scriptEnv(defaultSettings(), { ANTHROPIC_API_KEY: "env" }).ANTHROPIC_API_KEY).toBe("env");
    expect(scriptEnv({ ...defaultSettings(), apiKey: "saved" }, { ANTHROPIC_API_KEY: "env" }).ANTHROPIC_API_KEY).toBe("saved");
  });
});
