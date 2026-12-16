// Automatic updates from the GitHub Releases of SMASupportService/Meritage-Desktop (package.json
// build.publish). At startup the installed app reads latest.yml (Windows) or latest-mac.yml (macOS)
// from the newest release; when it names a higher version than package.json's, the update is offered.
//
// Windows: the installer downloads in the background, then the user is asked "Update ready. Restart now?"
// macOS: an app that is not signed with an Apple Developer ID cannot install updates itself, so the
//        user is told a new version is out and can open the release page to download the DMG.
const { app, dialog, shell } = require("electron");
const { autoUpdater } = require("electron-updater");

const RELEASES_URL = "https://github.com/SMASupportService/Meritage-Desktop/releases/latest";
const CAN_INSTALL = process.platform === "win32";

function checkForUpdates(win) {
  if (!app.isPackaged) return; // running from source: nothing to update

  autoUpdater.autoDownload = CAN_INSTALL;
  autoUpdater.autoInstallOnAppQuit = CAN_INSTALL; // "Later" still installs on the next quit

  autoUpdater.on("update-downloaded", async ({ version }) => {
    const { response } = await dialog.showMessageBox(win, {
      type: "info",
      title: "Update ready",
      message: "Update ready. Restart now?",
      detail: `Meritage Desktop ${version} has been downloaded. Restarting installs it; otherwise it installs the next time you quit.`,
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall());
  });

  if (!CAN_INSTALL) {
    autoUpdater.on("update-available", async ({ version }) => {
      const { response } = await dialog.showMessageBox(win, {
        type: "info",
        title: "Update available",
        message: `Meritage Desktop ${version} is available.`,
        detail: `You have ${app.getVersion()}. Download the new version, then drag it to Applications to replace this one.`,
        buttons: ["Download", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) shell.openExternal(RELEASES_URL);
    });
  }

  // No network, no release yet, or a release without the .yml file: not worth bothering the user.
  autoUpdater.on("error", (e) => console.error("Update check:", e.message));
  autoUpdater.checkForUpdates().catch((e) => console.error("Update check:", e.message));
}

module.exports = { checkForUpdates };
