// Automatic updates from the GitHub Releases of SMASupportService/Meritage-Desktop (package.json
// build.publish). The installed app reads latest.yml (Windows) or latest-mac.yml (macOS) from the
// newest release at startup, every hour while it's open, and when the user comes back to it. A
// version higher than package.json's shows in the app (renderer/features/updates.js).
//
// Windows: the installer downloads in the background; "Restart now" installs it, and so does the
//          next quit.
// macOS: an app that is not signed with an Apple Developer ID cannot install updates itself, so the
//        user gets a link to the release page to download the DMG.
const { app, BrowserWindow, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { dueForCheck, CHECK_EVERY_MS } = require("../lib/updates");
const jobs = require("./jobs.service");
const research = require("./contactResearch.service");
const email = require("./email.service");
const autorun = require("./autorun.service");

const RELEASES_URL = "https://github.com/SMASupportService/Meritage-Desktop/releases/latest";
const CAN_INSTALL = process.platform === "win32";

// phase: off (running from source) | idle | checking | current | downloading | ready (Windows:
// restart to install) | available (macOS: download by hand) | error
let state = { phase: "idle", version: null, percent: 0, checkedAt: null };

const status = () => ({ ...state, current: app.getVersion() });

function set(change) {
  state = { ...state, ...change };
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("update:status", status());
}

/** Asks GitHub now, unless a check or download is going on or an update is already waiting. */
async function check() {
  if (["off", "checking", "downloading", "ready"].includes(state.phase)) return status();
  // On macOS a version already found keeps its banner while a newer one is looked for.
  set({ phase: state.phase === "available" ? "available" : "checking", checkedAt: Date.now() });
  try {
    await autoUpdater.checkForUpdates(); // the events below move the phase on
  } catch { /* reported by the "error" event */ }
  return status();
}

/** Starts the checks. Call once. */
function start() {
  if (!app.isPackaged) return void set({ phase: "off" }); // running from source: nothing to update

  autoUpdater.autoDownload = CAN_INSTALL;
  autoUpdater.autoInstallOnAppQuit = CAN_INSTALL;
  autoUpdater.on("update-not-available", () => set({ phase: "current", version: null }));
  autoUpdater.on("update-available", ({ version }) => set({ phase: CAN_INSTALL ? "downloading" : "available", version, percent: 0 }));
  autoUpdater.on("download-progress", ({ percent }) => {
    if (Math.floor(percent) !== state.percent) set({ percent: Math.floor(percent) });
  });
  autoUpdater.on("update-downloaded", ({ version }) => set({ phase: "ready", version }));
  // No network, or a release without the .yml file: the next check tries again.
  autoUpdater.on("error", (e) => { console.error("Update check:", e.message); if (state.phase !== "ready") set({ phase: "error" }); });

  check();
  setInterval(check, CHECK_EVERY_MS);
  app.on("browser-window-focus", () => { if (dueForCheck(state.checkedAt)) check(); });
}

/** What a restart would cut off, in words for the confirmation; empty when nothing is running. */
function runningWork() {
  return [
    autorun.status().running && "the automatic run",
    jobs.runningJob() && "a job",
    research.status().running && "the contacts research agent",
    email.isRunning() && "the PE outreach scan",
  ].filter(Boolean);
}

/**
 * Windows: closes the app and installs the downloaded update. macOS: opens the release page. With
 * work running it does nothing and returns { busy: [...] }, unless `force` says to go ahead.
 */
function install({ force = false } = {}) {
  if (state.phase === "available") { shell.openExternal(RELEASES_URL); return { busy: [] }; }
  if (state.phase !== "ready") throw new Error("There is no update ready to install.");
  const busy = runningWork();
  if (busy.length && !force) return { busy };
  setImmediate(() => autoUpdater.quitAndInstall());
  return { busy: [] };
}

module.exports = { start, status, check, install };
