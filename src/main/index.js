// Electron main process: opens the window and registers the IPC routes. The Blue Book scripts
// (bluebook/, compiled to out/bluebook/) run as child processes; see docs/code-structure.md.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

// While developing, read .env (see .env.example) before anything uses process.env. Variables
// already set in the shell win. The installed app has no .env and uses the built-in defaults.
const ENV_FILE = path.join(__dirname, "..", "..", ".env");
if (!app.isPackaged && fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const { PRELOAD, RENDERER_HTML, APP_ICON } = require("./config");
const { registerIpc } = require("./ipc");
const jobs = require("./services/jobs.service");
const research = require("./services/contactResearch.service");
const email = require("./services/email.service");
const companies = require("./services/companies.service");
const autorun = require("./services/autorun.service");
const heartbeat = require("./services/heartbeat.service");
const updater = require("./services/updater.service");
const { isAutorunLaunch } = require("./lib/autorun");

// Windows groups taskbar buttons by this id; with Electron's own id the button can show Electron's icon.
const APP_ID = "com.meritagepartners.desktop"; // the same as package.json build.appId
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

// One copy at a time: a second launch (say, the user opening the app after it started at login)
// shows the window that is already open instead of running everything twice.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

function createWindow({ minimized = false } = {}) {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Meritage Desktop",
    icon: APP_ICON,
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  if (process.platform === "win32") {
    // The taskbar button takes its icon from these details; without them it shows the program's
    // own icon, which is Electron's when running from source.
    const relaunch = [process.execPath, ...(app.isPackaged ? [] : [app.getAppPath()])].map((p) => `"${p}"`).join(" ");
    win.setAppDetails({
      appId: APP_ID, appIconPath: APP_ICON, appIconIndex: 0,
      relaunchCommand: relaunch, relaunchDisplayName: "Meritage Desktop",
    });
  }
  win.loadFile(RENDERER_HTML);
  if (minimized) win.minimize();
  // Links open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  return win;
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && !app.isPackaged) app.dock?.setIcon(APP_ICON); // the built app uses its own icon
  registerIpc();
  // Started at login (the login item passes --autorun): open minimized and run the chosen services.
  const atLogin = isAutorunLaunch(process.argv);
  const win = createWindow({ minimized: atLogin });
  autorun.refreshLoginItem();
  // The weekday schedule (checked every minute) and Orchard's heartbeats (hourly; only while signed in).
  autorun.startScheduler();
  heartbeat.start();
  win.webContents.once("did-finish-load", () => updater.start());
  if (atLogin) {
    win.webContents.once("did-finish-load", () => {
      autorun.run({ reason: "login" }).catch((e) => console.error("Automatic run:", e.message));
    });
  }
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on("window-all-closed", () => {
  autorun.stop();
  jobs.stopJob();
  research.stop();
  email.stop();
  companies.resetPool();
  if (process.platform !== "darwin") app.quit();
});
