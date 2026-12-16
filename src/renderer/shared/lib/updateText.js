// What the update banner and the version line in the sidebar say. No DOM here.

/** The banner for an update the user can act on, or null. */
export function updateBanner(s) {
  if (s?.phase === "ready") return { text: `Meritage Desktop ${s.version} is ready. Restart to update; otherwise it installs when you close the app.`, action: "Restart now" };
  if (s?.phase === "available") return { text: `Meritage Desktop ${s.version} is available. You have ${s.current}. Download it, then drag it to Applications to replace this one.`, action: "Download" };
  return null;
}

/** The line under the version number; `asked` is true after the user pressed Check for updates. */
export function updateLine(s, asked = false) {
  switch (s?.phase) {
    case "off": return "Running from source";
    case "checking": return "Checking for updates…";
    case "downloading": return `Downloading ${s.version}… ${s.percent}%`;
    case "ready": return `${s.version} is ready to install`;
    case "available": return `${s.version} is available`;
    case "current": return "Up to date";
    case "error": return asked ? "Couldn't check for updates. Try again later." : "";
    default: return "";
  }
}
