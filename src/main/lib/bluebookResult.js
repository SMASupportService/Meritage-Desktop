// Pure rules for the Blue Book scripts' structured result: each run prints one last stdout line,
// `BLUEBOOK_RESULT {json}` (see RESULT_PREFIX in bluebook/bluebook-search.ts for the fields and
// what counts as a verified email). Reading it, and adding the metrics of several runs together.

const RESULT_PREFIX = "BLUEBOOK_RESULT ";
/** The metrics a check-in to Orchard reports, summed across the run's steps. */
const METRIC_KEYS = ["records_processed", "new_records", "emails_found", "verified_emails"];

const count = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; };

/** One output line's result ({ mode, records_processed, ...extras }), or null if it isn't one. */
function parseResultLine(line) {
  const s = String(line ?? "").trim();
  if (!s.startsWith(RESULT_PREFIX.trim())) return null;
  let data;
  try { data = JSON.parse(s.slice(RESULT_PREFIX.trim().length)); } catch { return null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const out = { ...data };
  for (const k of METRIC_KEYS) out[k] = count(data[k]);
  return out;
}

/** The last result in a block of output (a run prints one, at the end), or null. */
function lastResult(text) {
  let found = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const r = parseResultLine(line);
    if (r) found = r;
  }
  return found;
}

/**
 * Collects complete stdout lines from streamed chunks (a line can arrive in pieces) and keeps the
 * last result seen. push(chunk) per chunk; end() flushes what's left and returns the result.
 */
function resultCollector() {
  let rest = "";
  let result = null;
  const take = (line) => { const r = parseResultLine(line); if (r) result = r; };
  return {
    push(chunk) {
      const lines = (rest + String(chunk ?? "")).split(/\r?\n/);
      rest = lines.pop() ?? "";
      if (rest.length > 1_000_000) rest = ""; // a runaway line without a newline is not a result
      lines.forEach(take);
    },
    end() {
      if (rest) take(rest);
      rest = "";
      return result;
    },
    get result() { return result; },
  };
}

/** The four metrics, summed over results (null ones skipped). */
function sumMetrics(results = []) {
  const total = Object.fromEntries(METRIC_KEYS.map((k) => [k, 0]));
  for (const r of results) if (r) for (const k of METRIC_KEYS) total[k] += count(r[k]);
  return total;
}

/** A short note for a step, from its result. */
function resultNote(r) {
  if (!r) return "";
  const parts = [`${r.records_processed} processed`];
  if (r.new_records) parts.push(`${r.new_records} new`);
  if (r.mode === "emails" || r.mode === "agent") parts.push(`${r.emails_found} emails (${r.verified_emails} verified)`);
  if (r.websites_found) parts.push(`${r.websites_found} websites`);
  return parts.join(", ");
}

module.exports = { RESULT_PREFIX, METRIC_KEYS, parseResultLine, lastResult, resultCollector, sumMetrics, resultNote };
