// Pure rules for the Required tools rows: the dot colour ("ok", "warn", "bad" or "" for grey),
// the status text and which buttons show, from the status the main process reports.

export function postgresView(t) {
  const missing = !t.reachable && !t.installed;
  const buttons = { installPg: missing && t.canInstall, pgPassword: missing && t.canInstall && t.platform === "win32" };
  const row = (dot, text) => ({ dot, text, buttons });
  if (t.reachable && !t.authError) return row("ok", "is running.");
  if (t.reachable) return row("warn", "is running but refused the sign-in. Check the password in the connection string below.");
  if (t.installed) return row("warn", `is installed (${t.installed}) but not answering. Start it, or check the connection string below.`);
  if (t.needsBrew) return row("bad", "is required. Install Homebrew first.");
  if (t.canInstall) {
    return row("bad", t.platform === "win32" ? "is required. Choose a password for the new database server, then install." : "is required.");
  }
  return row("bad", t.platform === "win32"
    ? "is required. winget isn't available here; install it from postgresql.org/download/windows."
    : "is required. Install it with your system's package manager.");
}

/** `needed`: the research agent is set to Qwen. */
export function ollamaView(o, needed, needsBrew) {
  const buttons = {
    installOllama: !o.installed && !o.reachable && o.canInstall,
    startOllama: o.installed && !o.reachable,
    pullModel: o.reachable && !o.modelReady,
    getOllamaKey: o.reachable && o.modelReady && !o.freeSearch && !o.hasSearchKey,
  };
  const why = needed ? "" : " Only needed if the research agent is set to Qwen.";
  const warn = needed ? "warn" : "";
  const row = (dot, text) => ({ dot, text, buttons });
  if (!o.reachable && !o.installed) {
    return row(needed ? "bad" : "", o.canInstall ? `aren't installed.${why}`
      : needsBrew ? `aren't installed. Install Homebrew first.${why}`
      : `aren't installed. Install Ollama from ollama.com/download.${why}`);
  }
  if (!o.reachable) return row(warn, `are installed, but Ollama isn't running.${why}`);
  if (!o.modelReady) return row(warn, `are half done: Ollama is running, but ${o.model} isn't downloaded yet (several GB).${why}`);
  if (!o.freeSearch && !o.hasSearchKey) {
    return row(warn, needed
      ? `are ready (${o.model}). Add an Ollama API key below so Qwen can search the web.`
      : `are ready (${o.model}). To use Qwen, choose it as the research agent model below and add an Ollama API key for web search.`);
  }
  return row("ok", `are ready (${o.model}).`);
}

export function nodeView(n, needsBrew) {
  const buttons = { installNode: !n.path && n.canInstall };
  if (n.path) return { dot: "ok", text: `${n.version ?? ""} is installed. Not required: the app has Node.js ${n.builtIn} built in.`, buttons };
  return {
    dot: "",
    text: `isn't installed. Optional: the app runs on its built-in Node.js ${n.builtIn}. Install it only to run the Blue Book scripts from a terminal.` +
      (n.canInstall ? "" : needsBrew ? " (Install Homebrew first.)" : " Get it from nodejs.org."),
    buttons,
  };
}

export const claudeCodeText = (c) => c.path
  ? "Claude Code is installed. Sign in once by running \"claude\" in a terminal; searches then count against your Claude plan's usage limits, not the API."
  : "Claude Code isn't installed. Install it from claude.com/claude-code, run \"claude\" in a terminal once to sign in, then click Check again.";

/** What Run jobs still needs before every job can work. */
export function missingTools(t) {
  const missing = [];
  if (!t.reachable || t.authError) missing.push("PostgreSQL");
  const o = t.ollama;
  if (t.provider === "qwen" && !(o.reachable && o.modelReady && (o.freeSearch || o.hasSearchKey))) {
    missing.push("Ollama + Qwen (the research agent is set to Qwen)");
  }
  if (t.provider === "claude-code" && !t.claudeCode.path) missing.push("Claude Code (the research agent is set to Claude Code)");
  return missing;
}
