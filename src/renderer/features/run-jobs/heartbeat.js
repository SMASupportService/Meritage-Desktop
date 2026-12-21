// The Run page's small "Orchard: last check-in ..." line: the automatic run's heartbeat as Orchard
// sees it (GET /desktop/heartbeats, polled by the main process). Hidden for an older Orchard.
import { api } from "../../api.js";
import { $, show } from "../../shared/dom.js";
import { heartbeatText } from "../../shared/lib/heartbeatText.js";

function render(hb) {
  const line = heartbeatText(hb);
  const box = $("#heartbeat");
  box.className = `heartbeat muted-text${line?.tone ? ` ${line.tone}` : ""}`;
  box.textContent = line?.text ?? "";
  show("#heartbeat", !!line);
}

/** Ask Orchard again (after sign-in); a failure just leaves the line as it was. */
export function loadHeartbeat() {
  api.heartbeatRefresh().then(render).catch(() => {});
}

export function initHeartbeat() {
  api.onHeartbeatUpdate(render);
}
