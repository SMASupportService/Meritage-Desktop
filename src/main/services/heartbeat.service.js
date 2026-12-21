// Orchard's heartbeats: which jobs Orchard expects to check in and whether one missed its run.
// Polled at startup and every hour while signed in; a missed job gets one OS notification per day.
// The latest answer goes to the window as "heartbeat:update" (the Run page shows it). Also keeps
// the little state the schedule and the notifications need across restarts, in
// userData/heartbeat.json: { lastScheduledRun: "YYYY-MM-DD", notified: { [jobKey]: "YYYY-MM-DD" } }.
const { app, BrowserWindow, Notification } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crm = require("./crm.service");
const { cleanHeartbeats, missedToNotify, missedText } = require("../lib/heartbeat");
const { localDate } = require("../lib/autorun");

const POLL_MS = 60 * 60 * 1000;
const file = () => path.join(app.getPath("userData"), "heartbeat.json");

let saved;
function store() {
  if (saved) return saved;
  try { saved = JSON.parse(fs.readFileSync(file(), "utf8")); } catch { saved = {}; }
  if (!saved || typeof saved !== "object") saved = {};
  saved.notified ??= {};
  return saved;
}
/** Merge `patch` into the saved state. */
function remember(patch) {
  saved = { ...store(), ...patch };
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(saved, null, 2));
  } catch (e) { console.error("Heartbeat state:", e.message); }
}

/** { jobs, checkedAt, unsupported, error } from the last poll. */
let latest = { jobs: [], checkedAt: null, unsupported: false, error: null };
let timer = null;
let polling = null;

function publish() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("heartbeat:update", latest);
}

function notifyMissed(jobs) {
  const today = localDate(new Date());
  const due = missedToNotify(jobs, store().notified, today);
  if (!due.length) return;
  if (Notification.isSupported()) for (const j of due) new Notification(missedText(j)).show();
  remember({ notified: { ...store().notified, ...Object.fromEntries(due.map((j) => [j.key, today])) } });
}

/** Ask Orchard now. Not signed in: nothing to ask. An older Orchard (404) is quietly "unsupported". */
function refresh() {
  if (!crm.isSignedIn()) return Promise.resolve(latest);
  polling ??= (async () => {
    try {
      const r = await crm.heartbeats();
      const jobs = cleanHeartbeats(r);
      latest = { jobs, checkedAt: new Date().toISOString(), unsupported: !!r.unsupported, error: null };
      notifyMissed(jobs);
    } catch (e) {
      latest = { ...latest, checkedAt: new Date().toISOString(), error: e.message };
    } finally {
      polling = null;
      publish();
    }
    return latest;
  })();
  return polling;
}

/** At startup: poll now and every hour (each poll does nothing while signed out). */
function start() {
  if (timer) return;
  refresh();
  timer = setInterval(refresh, POLL_MS);
  timer.unref?.();
}

function stop() {
  clearInterval(timer);
  timer = null;
}

const status = () => latest;

module.exports = { start, stop, refresh, status, store, remember };
