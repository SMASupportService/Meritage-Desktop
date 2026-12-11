// The job output log on Run jobs, mirrored to the Settings tool log while a tool installs.
import { $, el } from "../../shared/dom.js";

const log = $("#log");
const toolLog = $("#toolLog");
let mirrorToTools = false;

function appendTo(box, text, stream, max) {
  box.append(el("span", { className: stream, textContent: text }));
  // Keep the log from growing without bound on long runs.
  while (box.childNodes.length > max) box.firstChild.remove();
}

/** Writes job output to the Run jobs log, and to the Settings tool log while a tool installs. */
export function output(text, stream = "stdout") {
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  appendTo(log, text, stream, 5000);
  if (atBottom) log.scrollTop = log.scrollHeight;
  if (!mirrorToTools) return;
  toolLog.classList.remove("hidden");
  appendTo(toolLog, text, stream, 2000);
  toolLog.scrollTop = toolLog.scrollHeight;
}

/** Starts or stops copying output to the Settings tool log; starting clears it. */
export function mirrorToToolLog(on) {
  mirrorToTools = on;
  if (on) toolLog.replaceChildren();
}

export const clearLog = () => log.replaceChildren();
