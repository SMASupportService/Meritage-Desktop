// Pure rules for the automatic run: what the user may set, which steps run (and which are skipped,
// with why), how the app is launched at login, and the Mac LaunchAgent. No Electron here.

/** The launch flag the login item adds; the app runs the steps when it sees it. */
const AUTORUN_FLAG = "--autorun";
const LAUNCH_AGENT_LABEL = "com.meritage.desktop.autorun";

/**
 * The weekday schedule: run the steps on these ISO weekdays (1 = Monday ... 7 = Sunday) at this
 * local time, at most once a day. The app has to be open (it checks every minute): a computer that
 * is asleep or off at that time doesn't run, and a sleeping Mac won't wake for it. Orchard notices
 * the missing check-in on its side (GET /desktop/heartbeats reports the job as missed).
 */
const DEFAULT_SCHEDULE = { enabled: false, days: [1, 2, 3, 4, 5], time: "07:00" };

const DEFAULT_AUTORUN = {
  startAtLogin: false,
  blueBook: true,
  searchLocation: "", // empty: the Search step is skipped, the other Blue Book steps still run
  searchTrades: "",
  searchMaxPages: "",
  jobLimit: "", // details, emails and agent: empty = every company waiting
  contacts: true,
  contactsLimit: 20,
  email: true,
  emailLimit: "", // empty = the whole inbox
  schedule: DEFAULT_SCHEDULE,
};

const text = (v, max = 200) => (v == null ? "" : String(v).trim().slice(0, max));
/** A whole number ≥ 1 as a string, or "" (no limit). */
const limit = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 1 ? String(n) : ""; };

/** "HH:MM" (24-hour) or null. */
function cleanTime(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? "").trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** The schedule settings checked: days are distinct ISO weekdays in order; a bad time is the default. */
function cleanSchedule(input) {
  const i = input && typeof input === "object" ? input : {};
  const days = Array.isArray(i.days)
    ? [...new Set(i.days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b)
    : [...DEFAULT_SCHEDULE.days];
  return {
    enabled: typeof i.enabled === "boolean" ? i.enabled : DEFAULT_SCHEDULE.enabled,
    days,
    time: cleanTime(i.time) ?? DEFAULT_SCHEDULE.time,
  };
}

/** The saved automatic-run settings, every field checked; unknown fields dropped. */
function cleanAutorun(input = {}) {
  const i = input && typeof input === "object" ? input : {};
  const bool = (k) => (typeof i[k] === "boolean" ? i[k] : DEFAULT_AUTORUN[k]);
  const contactsLimit = Math.min(200, Math.max(1, Math.floor(Number(i.contactsLimit)) || DEFAULT_AUTORUN.contactsLimit));
  return {
    startAtLogin: bool("startAtLogin"),
    blueBook: bool("blueBook"),
    searchLocation: text(i.searchLocation),
    searchTrades: text(i.searchTrades),
    searchMaxPages: limit(i.searchMaxPages),
    jobLimit: limit(i.jobLimit),
    contacts: bool("contacts"),
    contactsLimit,
    email: bool("email"),
    emailLimit: limit(i.emailLimit),
    schedule: cleanSchedule(i.schedule),
  };
}

const pad = (n) => String(n).padStart(2, "0");
/** The local calendar date "YYYY-MM-DD" of a moment. */
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** ISO weekday of a moment in local time: 1 = Monday ... 7 = Sunday. */
const isoWeekday = (d) => d.getDay() || 7;
/** That day's scheduled moment, in local time. */
function atTime(day, time) {
  const [h, m] = time.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

/**
 * Whether the scheduled run should start now: the schedule is on, today is a chosen weekday, the
 * time has come, and it hasn't run today (`lastRunDate`, the local "YYYY-MM-DD" of the last
 * scheduled run). Once the time has passed it stays due for the rest of the day, so an app opened
 * at 9:00 catches up on a 7:00 run; the next day it starts over.
 */
function isDue(schedule, now = new Date(), lastRunDate = null) {
  const s = cleanSchedule(schedule);
  if (!s.enabled || !s.days.includes(isoWeekday(now))) return false;
  if (lastRunDate === localDate(now)) return false;
  return now >= atTime(now, s.time);
}

/** When the schedule next starts a run (now, if it is due), or null when it is off or has no days. */
function nextRunAt(schedule, now = new Date(), lastRunDate = null) {
  const s = cleanSchedule(schedule);
  if (!s.enabled || !s.days.length) return null;
  if (isDue(s, now, lastRunDate)) return new Date(now);
  for (let i = 0; i < 8; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (!s.days.includes(isoWeekday(day))) continue;
    const at = atTime(day, s.time);
    if (at > now && !(i === 0 && lastRunDate === localDate(now))) return at;
  }
  return null;
}

/**
 * A run's status for the Orchard check-in: "ok" when every step that wasn't skipped is done (a run
 * where everything was skipped counts as ok), "failed" when none of them succeeded or the run
 * stopped before its steps (`error`), "partial" otherwise.
 */
function checkinStatus(steps = [], error = null) {
  const ran = steps.filter((s) => s.status !== "skipped");
  const done = ran.filter((s) => s.status === "done").length;
  if (error && !done) return "failed";
  if (done === ran.length && !error) return "ok";
  return done ? "partial" : "failed";
}

/**
 * The POST /desktop/checkins body for a finished run (the contract Orchard implements):
 * { job: "bluebook", status, started_at, finished_at, host, metrics, steps: [{ key, status, note }], note? }
 * `metrics` are the Blue Book results summed across steps (lib/bluebookResult.js sumMetrics).
 */
function checkinPayload({ startedAt, finishedAt, steps = [], error = null, reason = null }, { host, metrics }) {
  const note = [error, reason ? `Started by: ${reason}.` : null].filter(Boolean).join(" ");
  return {
    job: "bluebook",
    status: checkinStatus(steps, error),
    started_at: new Date(startedAt).toISOString(),
    finished_at: new Date(finishedAt ?? Date.now()).toISOString(),
    host: String(host ?? ""),
    metrics,
    steps: steps.map((s) => ({ key: s.id, status: s.status, note: s.note ?? "" })),
    ...(note ? { note } : {}),
  };
}

/**
 * The steps of one automatic run, in order. Each: { id, label, kind: "job"|"contacts"|"email",
 * job?, options?, skip? } where skip says why the step won't run. `provider` is the research
 * agent setting: the paid Claude API never runs without a limit.
 */
function autorunSteps(a, { provider } = {}) {
  const s = cleanAutorun(a);
  const steps = [];
  if (s.blueBook) {
    const lim = s.jobLimit ? { limit: s.jobLimit } : {};
    steps.push({
      id: "search", label: "Blue Book: search", kind: "job", job: "search",
      options: { location: s.searchLocation, trades: s.searchTrades, ...(s.searchMaxPages ? { maxPages: s.searchMaxPages } : {}) },
      skip: s.searchLocation && s.searchTrades ? null : "No search location and trades set.",
    });
    steps.push({ id: "details", label: "Blue Book: fill details", kind: "job", job: "details", options: lim, skip: null });
    steps.push({ id: "emails", label: "Blue Book: find emails", kind: "job", job: "emails", options: lim, skip: null });
    steps.push({
      id: "agent", label: "Blue Book: research agent", kind: "job", job: "agent", options: lim,
      skip: provider === "claude" && !s.jobLimit ? "The Claude API costs money: set a limit to run it automatically." : null,
    });
  }
  if (s.contacts) {
    steps.push({ id: "contacts", label: "CRM contacts: research agent", kind: "contacts", options: { limit: s.contactsLimit, skipEdited: true }, skip: null });
  }
  if (s.email) {
    steps.push({ id: "email", label: "PE outreach scan", kind: "email", options: { limit: Number(s.emailLimit) || 0 }, skip: null });
  }
  return steps;
}

/** The arguments the login item starts the app with (a dev run also needs the app's folder). */
const launchArgs = ({ isPackaged, appPath }) => [...(isPackaged ? [] : [appPath]), AUTORUN_FLAG];

/** Whether this launch came from the login item. */
const isAutorunLaunch = (argv = []) => argv.includes(AUTORUN_FLAG);

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The Mac LaunchAgent that opens the app at login (~/Library/LaunchAgents/<label>.plist). */
function launchAgentPlist(programArgs, label = LAUNCH_AGENT_LABEL) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `  <key>Label</key><string>${xml(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...programArgs.map((a) => `    <string>${xml(a)}</string>`),
    "  </array>",
    "  <key>RunAtLoad</key><true/>",
    "  <key>ProcessType</key><string>Interactive</string>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** The notification at the end of a run: one line per step. */
function summaryText(steps) {
  return steps.map((s) => `${s.label}: ${s.status === "done" ? s.note || "done" : s.status === "skipped" ? `skipped${s.note ? ` (${s.note})` : ""}` : `${s.status}${s.note ? ` (${s.note})` : ""}`}`).join("\n");
}

module.exports = {
  AUTORUN_FLAG, LAUNCH_AGENT_LABEL, DEFAULT_AUTORUN, DEFAULT_SCHEDULE, cleanAutorun, cleanSchedule, autorunSteps,
  launchArgs, isAutorunLaunch, launchAgentPlist, summaryText, localDate, isoWeekday, isDue, nextRunAt,
  checkinStatus, checkinPayload,
};
