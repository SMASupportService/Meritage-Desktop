// Pure rules for the automatic run: what the user may set, which steps run (and which are skipped,
// with why), how the app is launched at login, and the Mac LaunchAgent. No Electron here.

/** The launch flag the login item adds; the app runs the steps when it sees it. */
const AUTORUN_FLAG = "--autorun";
const LAUNCH_AGENT_LABEL = "com.meritage.desktop.autorun";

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
};

const text = (v, max = 200) => (v == null ? "" : String(v).trim().slice(0, max));
/** A whole number ≥ 1 as a string, or "" (no limit). */
const limit = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 1 ? String(n) : ""; };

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
  AUTORUN_FLAG, LAUNCH_AGENT_LABEL, DEFAULT_AUTORUN, cleanAutorun, autorunSteps, launchArgs, isAutorunLaunch,
  launchAgentPlist, summaryText,
};
