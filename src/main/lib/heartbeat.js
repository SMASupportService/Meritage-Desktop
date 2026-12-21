// Pure rules for Orchard's heartbeats (GET /desktop/heartbeats): which jobs Orchard expects to check
// in, whether one missed its run, and which missed runs still need a notification (once per job
// per day). No Electron here.

const str = (v) => (v == null ? null : String(v));

/** The response's jobs, each field checked: [{ key, name, enabled, last_checkin_at, last_status, missed, expected_by }]. */
function cleanHeartbeats(data) {
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  return jobs
    .filter((j) => j && typeof j === "object" && j.key != null && String(j.key).trim())
    .map((j) => ({
      key: String(j.key).trim(),
      name: str(j.name) || String(j.key).trim(),
      enabled: j.enabled !== false,
      last_checkin_at: str(j.last_checkin_at),
      last_status: str(j.last_status),
      missed: j.missed === true,
      expected_by: str(j.expected_by),
    }));
}

/**
 * The missed jobs to notify about now: enabled, missed, and not already notified today.
 * `notified` maps job key -> the local "YYYY-MM-DD" it was last notified; `today` is that date now.
 */
function missedToNotify(jobs, notified = {}, today) {
  return jobs.filter((j) => j.enabled && j.missed && notified?.[j.key] !== today);
}

/** The notification for a missed job. */
function missedText(job) {
  const when = job.last_checkin_at ? `Last check-in: ${new Date(job.last_checkin_at).toLocaleString()}.` : "No check-in yet.";
  return { title: `Meritage Desktop: ${job.name} missed its run`, body: `Orchard expected a check-in${job.expected_by ? ` by ${new Date(job.expected_by).toLocaleString()}` : ""}. ${when}` };
}

module.exports = { cleanHeartbeats, missedToNotify, missedText };
