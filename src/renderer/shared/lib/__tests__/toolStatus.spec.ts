import { describe, it, expect } from "vitest";
import { postgresView, ollamaView, nodeView, missingTools } from "../toolStatus.js";

const pg = (over = {}) => ({ platform: "win32", installed: null, reachable: false, canInstall: true, needsBrew: false, ...over });
const ollama = (over = {}) => ({
  model: "qwen3.5:9b", installed: true, reachable: true, modelReady: true, hasSearchKey: false, freeSearch: false, canInstall: true, ...over,
});

describe("postgresView", () => {
  it("is green when the server answers and accepts the sign-in", () => {
    expect(postgresView(pg({ reachable: true }))).toMatchObject({ dot: "ok", buttons: { installPg: false } });
  });

  it("warns on a refused sign-in", () => {
    expect(postgresView(pg({ reachable: true, authError: "bad password" })).dot).toBe("warn");
  });

  it("offers the install, with a password field on Windows only", () => {
    expect(postgresView(pg()).buttons).toEqual({ installPg: true, pgPassword: true });
    expect(postgresView(pg({ platform: "darwin" })).buttons).toEqual({ installPg: true, pgPassword: false });
  });

  it("asks for Homebrew first on a Mac without it", () => {
    expect(postgresView(pg({ platform: "darwin", canInstall: false, needsBrew: true })).text).toContain("Homebrew");
  });
});

describe("ollamaView", () => {
  it("is grey, not red, when Qwen isn't the chosen agent", () => {
    const v = ollamaView(ollama({ installed: false, reachable: false }), false, false);
    expect(v.dot).toBe("");
    expect(v.text).toContain("Only needed if");
  });

  it("shows the one next step: start, then download", () => {
    expect(ollamaView(ollama({ reachable: false }), true, false).buttons).toMatchObject({ startOllama: true, pullModel: false });
    expect(ollamaView(ollama({ modelReady: false }), true, false).buttons).toMatchObject({ startOllama: false, pullModel: true });
  });

  it("asks for a search key only with Ollama search", () => {
    expect(ollamaView(ollama(), true, false)).toMatchObject({ dot: "warn", buttons: { getOllamaKey: true } });
    expect(ollamaView(ollama({ freeSearch: true }), true, false)).toMatchObject({ dot: "ok", buttons: { getOllamaKey: false } });
  });
});

describe("nodeView", () => {
  it("is optional: grey when missing", () => {
    expect(nodeView({ builtIn: "24", path: null, canInstall: true }, false)).toMatchObject({ dot: "", buttons: { installNode: true } });
  });
});

describe("missingTools", () => {
  const ready = { reachable: true, provider: "claude", ollama: ollama({ hasSearchKey: true }), claudeCode: { path: "/bin/claude" } };

  it("is empty when everything the chosen agent needs is there", () => {
    expect(missingTools(ready)).toEqual([]);
  });

  it("lists PostgreSQL, and the chosen agent's tool", () => {
    expect(missingTools({ ...ready, reachable: false })).toEqual(["PostgreSQL"]);
    expect(missingTools({ ...ready, provider: "claude-code", claudeCode: { path: null } })[0]).toContain("Claude Code");
    expect(missingTools({ ...ready, provider: "qwen", ollama: ollama() })[0]).toContain("Qwen");
  });

  it("doesn't need a search key with no-key search", () => {
    expect(missingTools({ ...ready, provider: "qwen", ollama: ollama({ freeSearch: true }) })).toEqual([]);
  });
});
