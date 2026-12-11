// Pure rules about the research agent choice.

/** The agent card's description: plain text, then a note, which is bold when it warns about cost. */
export function agentDescription(p) {
  if (p === "qwen") {
    return { text: "Qwen, running on this computer, searches the web for companies still missing a website or email. ",
      note: "Free; slower than Claude.", warn: false };
  }
  if (p === "claude-code") {
    return { text: "Claude searches the web for companies still missing a website or email. ",
      note: "Runs through Claude Code on your Claude plan: no API cost, but it uses your plan's usage limits.", warn: false };
  }
  return { text: "Claude searches the web for companies still missing a website or email. ",
    note: "Uses the Claude API and costs money.", warn: true };
}

/** Only the paid Claude API asks before running. Returns the question, or null. */
export function costQuestion(p, limit) {
  if (p !== "claude") return null;
  return `The research agent calls the Claude API and costs money${limit ? "" : " — no limit is set, so it will research every remaining company"}. Continue?`;
}
