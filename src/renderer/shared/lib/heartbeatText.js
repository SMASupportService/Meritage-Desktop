// Pure: the Run page's one-line heartbeat, from Orchard's heartbeats ({ jobs, unsupported, error }).

/**
 * { text, tone } for the Blue Book job ("bluebook"), or null when there is nothing to show (an
 * older Orchard without heartbeats, no answer yet, or Orchard doesn't track the job). tone is the
 * class: "ok", "partial", "failed" or "missed".
 */
export function heartbeatText(hb, { key = "bluebook", format = (iso) => new Date(iso).toLocaleString() } = {}) {
  if (!hb || hb.unsupported) return null;
  const job = (hb.jobs ?? []).find((j) => j.key === key);
  if (!job || job.enabled === false) return null;
  const last = job.last_checkin_at ? `last check-in ${format(job.last_checkin_at)}${job.last_status ? ` (${job.last_status})` : ""}` : "no check-in yet";
  if (job.missed) {
    return { text: `Orchard: missed run${job.expected_by ? `, expected by ${format(job.expected_by)}` : ""}; ${last}`, tone: "missed" };
  }
  const tone = ["ok", "partial", "failed"].includes(job.last_status) ? job.last_status : "";
  return { text: `Orchard: ${last}`, tone };
}
