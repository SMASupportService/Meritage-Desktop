// What this computer can install with: winget on Windows, Homebrew on a Mac.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const BREW_PATHS = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]; // Apple Silicon, Intel

const findBrew = () => BREW_PATHS.find((p) => fs.existsSync(p)) ?? null;

// winget.exe is an app alias that fs.existsSync can't follow, so look for the link itself.
const hasWinget = () => {
  try { return !!fs.lstatSync(path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe")); } catch { return false; }
};

const canInstallHere = () => (process.platform === "win32" ? hasWinget() : process.platform === "darwin" && !!findBrew());

/** A PATH that finds Homebrew's tools: apps opened from the Dock don't get the shell's PATH. */
const brewEnv = (brew) => ({ ...process.env, PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ""}` });

/** The winget arguments for a quiet install of one package. */
const wingetInstall = (id) => ["install", "--id", id, "--exact", "--source", "winget",
  "--accept-package-agreements", "--accept-source-agreements", "--silent"];

/** Homebrew's installer asks for the Mac password, so it runs in Terminal where the user can type it. */
function installBrew() {
  if (process.platform !== "darwin") throw new Error("Homebrew is only used on macOS.");
  const cmd = '/bin/bash -c \\"$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\\"';
  execFile("osascript", ["-e", `tell application "Terminal" to do script "${cmd}"`, "-e", 'tell application "Terminal" to activate']);
}

module.exports = { findBrew, hasWinget, canInstallHere, brewEnv, wingetInstall, installBrew };
