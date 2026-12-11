// Pure formatting helpers.

/** A web address without the scheme, "www." or trailing slash, for display. */
export const shortUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** "1–200 of 1,234", or a no-results message. */
export const pageLabel = (offset, shown, total) =>
  total ? `${(offset + 1).toLocaleString()}–${(offset + shown).toLocaleString()} of ${total.toLocaleString()}` : "No companies match.";

/** The log line written when a job ends. */
export function jobExitText(job, code, signal) {
  const ok = code === 0;
  const how = ok ? "finished" : signal || code === null ? "stopped" : `exited with code ${code}`;
  return { ok, text: `\n${ok ? "✓" : "✗"} ${job} ${how}\n\n` };
}
