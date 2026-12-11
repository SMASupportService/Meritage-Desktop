// Electron main process: opens the window and registers the IPC routes. The Blue Book scripts
// (bluebook/, compiled to out/bluebook/) run as child processes; see docs/code-structure.md.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

// While developing, read .env (see .env.example) before anything uses process.env. Variables
// already set in the shell win. The installed app has no .env and uses the built-in defaults.
const ENV_FILE = path.join(__dirname, "..", "..", ".env");
if (!app.isPackaged && fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const { PRELOAD, RENDERER_HTML } = require("./config");
const { registerIpc } = require("./ipc");
const jobs = require("./services/jobs.service");
const research = require("./services/contactResearch.service");
const email = require("./services/email.service");
const companies = require("./services/companies.service");

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Meritage Desktop",
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(RENDERER_HTML);
  // Links open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on("window-all-closed", () => {
  jobs.stopJob();
  research.stop();
  email.stop();
  companies.resetPool();
  if (process.platform !== "darwin") app.quit();
});
