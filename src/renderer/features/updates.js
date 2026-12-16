// New versions of the app: the banner above every page when one can be installed, and the version
// line with Check for updates in the sidebar. The checking is in main/services/updater.service.js.
import { api, errorText } from "../api.js";
import { $, show } from "../shared/dom.js";
import { updateBanner, updateLine } from "../shared/lib/updateText.js";

let status = null;
let later = null; // the version the user chose to leave for later; its banner stays hidden
let asked = false;

function draw(next) {
  status = next;
  const banner = updateBanner(status);
  show("#updateBanner", !!banner && later !== status.version);
  if (banner) {
    $("#updateText").textContent = banner.text;
    $("#updateAction").textContent = banner.action;
  }
  $("#appVersion").textContent = `Version ${status.current}`;
  $("#updateLine").textContent = updateLine(status, asked);
  $("#updateCheck").textContent = banner ? "Show update" : "Check for updates";
  $("#updateCheck").disabled = ["checking", "downloading"].includes(status.phase);
  show("#updateCheck", status.phase !== "off");
}

async function install() {
  try {
    const { busy } = await api.updateInstall();
    if (busy.length && confirm(`Restarting now stops ${busy.join(" and ")}. Restart anyway?`)) await api.updateInstall({ force: true });
  } catch (e) {
    $("#updateText").textContent = errorText(e);
  }
}

export const loadUpdates = async () => draw(await api.updateStatus());

export function initUpdates() {
  api.onUpdateStatus(draw);
  $("#updateAction").addEventListener("click", install);
  $("#updateLater").addEventListener("click", () => { later = status.version; draw(status); });
  $("#updateCheck").addEventListener("click", async () => {
    asked = true;
    later = null;
    draw(updateBanner(status) ? status : await api.updateCheck());
  });
}
