// Pure rules for the Run jobs page: which script and arguments each job runs.

/** A non-negative whole number as a string, or null when the field was left empty. */
const num = (v) => (v === "" || v == null ? null : String(Math.max(0, Math.floor(Number(v)))));

/** The script and arguments for a job. Only these known jobs can be run. */
function buildJob(job, o = {}) {
  const search = "bluebook-search.mjs";
  const args = [];
  const opt = (flag, v) => { const n = num(v); if (n !== null) args.push(flag, n); };
  switch (job) {
    case "setup":
      return [search, "--setup"];
    case "search": {
      if (!o.location?.trim() || !o.trades?.trim()) throw new Error("Location and trades are both required.");
      args.push("--location", o.location.trim(), "--trades", o.trades.trim());
      if (o.details) args.push("--details");
      opt("--max-pages", o.maxPages);
      opt("--delay", o.delay);
      return [search, ...args];
    }
    case "details":
      args.push("--fill-details");
      opt("--limit", o.limit);
      opt("--delay", o.delay);
      return [search, ...args];
    case "emails":
      args.push("--emails");
      if (o.recheck) args.push("--recheck");
      opt("--limit", o.limit);
      opt("--delay", o.delay);
      return [search, ...args];
    case "agent":
      if (o.recheck) args.push("--recheck");
      opt("--limit", o.limit);
      opt("--concurrency", o.concurrency);
      return ["bluebook-agent.mjs", ...args];
    default:
      throw new Error(`Unknown job "${job}".`);
  }
}

module.exports = { num, buildJob };
