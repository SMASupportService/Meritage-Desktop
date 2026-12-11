// Node.js, optional: the app runs the Blue Book scripts with the Node.js built into Electron, so a
// separate Node.js is only needed to run them from a terminal, or via "Node.js executable" in Settings.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { runProcess } = require("../jobs.service");
const { findBrew, brewEnv, canInstallHere, wingetInstall } = require("./system.service");

/** A Node.js installed on this machine (not the one built into the app), or null. */
function findNode() {
  const exe = process.platform === "win32" ? "node.exe" : "node";
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  if (process.platform === "win32") dirs.push(path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs"));
  else dirs.push("/opt/homebrew/bin", "/usr/local/bin"); // apps opened from the Dock don't get the shell's PATH
  return dirs.map((d) => path.join(d, exe)).find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) ?? null;
}

function nodeStatus() {
  const found = findNode();
  let version = null;
  if (found) {
    try { version = execFileSync(found, ["--version"], { encoding: "utf8", timeout: 5000, windowsHide: true }).trim(); } catch { /* broken install */ }
  }
  return { builtIn: process.versions.node, path: found, version, canInstall: canInstallHere() };
}

function installNode() {
  if (findNode()) throw new Error("Node.js is already installed.");
  if (process.platform === "win32") {
    const args = wingetInstall("OpenJS.NodeJS.LTS");
    return runProcess("install-node", "winget", args, {}, `winget ${args.join(" ")}\nWindows will ask for permission to install.`);
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    return runProcess("install-node", brew, ["install", "node"], { env: brewEnv(brew) }, "brew install node");
  }
  throw new Error("Install Node.js from nodejs.org.");
}

module.exports = { nodeStatus, installNode };
