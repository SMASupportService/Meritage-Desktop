// The automatic run: starting the app at login (Windows login item, Mac LaunchAgent) and running
// the chosen services one after another: the Blue Book jobs (search, fill details, find emails,
// research agent), the CRM contacts research agent, and the PE outreach scan. One at a time, so
// the Claude plan is not asked for three things at once. Nothing is saved to the CRM: contact
// suggestions still wait for the user's review. The run's state goes to the window as
// "autorun:update" events, and a notification says how it went.
const { app, BrowserWindow, Notification } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const settings = require("./settings.service");
const jobs = require("./jobs.service");
const crm = require("./crm.service");
const research = require("./contactResearch.service");
const email = require("./email.service");
const {
  LAUNCH_AGENT_LABEL, cleanAutorun, autorunSteps, launchArgs, launchAgentPlist, summaryText,
} = require("../lib/autorun");

/** { running, stopping, startedAt, finishedAt, error, steps: [{ id, label, status, note }] } */
let state = { running: false, stopping: false, steps: [] };

const view = () => ({ ...state, steps: state.steps.map((s) => ({ id: s.id, label: s.label, status: s.status, note: s.note ?? "" })) });
function publish() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("autorun:update", view());
}

const launchAgentFile = () => path.join(os.homedir(), "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
const supported = () => process.platform === "win32" || process.platform === "darwin";

/** Turn opening at login on or off for this computer. */
function applyLoginItem(on) {
  const args = launchArgs({ isPackaged: app.isPackaged, appPath: app.getAppPath() });
  if (process.platform === "win32") {
    app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args });
  } else if (process.platform === "darwin") {
    // A LaunchAgent works on every macOS version, and for a dev run too (the login item API
    // can't pass arguments on a Mac).
    const file = launchAgentFile();
    if (on) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, launchAgentPlist([process.execPath, ...args]));
    } else {
      fs.rmSync(file, { force: true });
    }
  } else if (on) {
    throw new Error("Starting at login is only set up for Windows and macOS.");
  }
}

const config = () => cleanAutorun(settings.get().autorun);

/** What the Settings card shows. */
function get() {
  return { settings: config(), state: view(), supported: supported(), packaged: app.isPackaged };
}

function save(input) {
  const next = cleanAutorun(input);
  applyLoginItem(next.startAtLogin && supported());
  settings.save({ ...settings.get(), autorun: next });
  return get();
}

/** At startup: keep the login item pointing at this copy of the app (it may have moved or updated). */
function refreshLoginItem() {
  try { if (supported() && config().startAtLogin) applyLoginItem(true); } catch { /* not fatal */ }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(done) {
  while (!done()) await wait(2000);
}

/** One step; sets its status and note. */
async function runStep(step) {
  if (step.kind === "job") {
    if (jobs.runningJob()) throw new Error(`"${jobs.runningJob()}" was already running.`);
    const r = await jobs.runJob(step.job, step.options);
    if (state.stopping) return;
    if (r.error) throw new Error(r.error);
    if (r.code !== 0) throw new Error(r.signal ? `Stopped (${r.signal}).` : `Exited with code ${r.code}; see the Run jobs log.`);
    step.note = "Done; details in the Run jobs log.";
    return;
  }
  if (step.kind === "contacts") {
    step.note = "Downloading contact changes…";
    publish();
    await crm.sync();
    let started;
    try {
      started = await research.start(step.options);
    } catch (e) {
      if (/Nothing to research/i.test(e.message)) { step.status = "skipped"; step.note = "Nothing to research."; return; }
      throw e;
    }
    step.note = `Researching ${started.items.length} contacts…`;
    publish();
    await until(() => !research.status().running);
    const r = research.status();
    if (r.error) throw new Error(r.error);
    const withSuggestions = r.items.filter((i) => i.suggestions?.length).length;
    step.note = `${withSuggestions} of ${r.items.length} contacts have suggestions to review on the Contacts page.`;
    return;
  }
  if (step.kind === "email") {
    step.note = "Scanning…";
    publish();
    await email.start(step.options);
    await until(() => !email.isRunning());
    const s = (await email.status()).scan;
    if (s.error) throw new Error(s.error);
    step.note = `${s.threads} threads read, ${s.found} look like outreach.`;
  }
}

/** Run every chosen step, one after another. `reason`: "login" or "manual". */
async function run({ reason = "manual" } = {}) {
  if (state.running) throw new Error("The automatic run is already going.");
  const s = settings.get();
  const steps = autorunSteps(s.autorun, { provider: s.agentProvider })
    .map((st) => ({ ...st, status: st.skip ? "skipped" : "queued", note: st.skip ?? "" }));
  if (!steps.length) throw new Error("Choose at least one service to run.");
  state = { running: true, stopping: false, reason, startedAt: new Date().toISOString(), finishedAt: null, error: null, steps };
  publish();
  (async () => {
    try {
      // The app is locked until CRM sign-in, and so is the automatic run.
      const signIn = await crm.verify();
      if (!signIn.signedIn) throw new Error("Not signed in to the CRM: open the app and sign in, then run again.");
      for (const step of steps) {
        if (state.stopping) break;
        if (step.status !== "queued") continue;
        step.status = "running";
        publish();
        try {
          await runStep(step);
          if (step.status === "running") step.status = state.stopping ? "stopped" : "done";
        } catch (e) {
          step.status = "failed";
          step.note = e.message;
        }
        publish();
      }
    } catch (e) {
      state.error = e.message;
    } finally {
      for (const st of steps) if (st.status === "queued" || st.status === "running") st.status = "stopped";
      state.running = false;
      state.stopping = false;
      state.finishedAt = new Date().toISOString();
      publish();
      notify();
    }
  })();
  return view();
}

function notify() {
  if (!Notification.isSupported()) return;
  new Notification({
    title: state.error ? "Meritage Desktop: automatic run stopped" : "Meritage Desktop: automatic run finished",
    body: state.error || summaryText(state.steps),
  }).show();
}

function stop() {
  if (!state.running) return view();
  state.stopping = true;
  jobs.stopJob();
  research.stop();
  email.stop();
  publish();
  return view();
}

const status = () => view();

module.exports = { get, save, run, stop, status, refreshLoginItem };
