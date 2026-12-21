// Renderer entry point: CRM sign-in first, then navigation, loading, and what happens when a job
// ends. UI only: everything privileged goes through api.js (window.api from preload.js).
import { api } from "./api.js";
import { $, $$ } from "./shared/dom.js";
import { jobExitText } from "./shared/lib/format.js";
import { output, mirrorToToolLog } from "./features/run-jobs/log.js";
import { setRunning, startJob } from "./features/run-jobs/jobs.js";
import { initRunJobs, loadStats, loadMeta } from "./features/run-jobs/runJobs.js";
import { initHeartbeat, loadHeartbeat } from "./features/run-jobs/heartbeat.js";
import { initCompanies, loadCompanies } from "./features/companies/companies.js";
import { initContacts, loadContacts, resetContacts } from "./features/contacts/contacts.js";
import { initResearch } from "./features/contacts/research.js";
import { initEmail, loadEmail } from "./features/email/email.js";
import { initAccounting, loadAccounting, applyAccountingAccess, resetAccounting } from "./features/accounting/accounting.js";
import { initAskQwen, loadAskQwen, resetAskQwen } from "./features/accounting/askQwen.js";
import { initBudget, loadBudget } from "./features/accounting/budget.js";
import { initAuth, start, sessionEnded } from "./features/auth/auth.js";
import { initSettingsForm, loadSettings } from "./features/settings/settingsForm.js";
import { initAutorun, loadAutorun } from "./features/settings/autorun.js";
import { initRequiredTools, checkTools, startOllamaThenPull, TOOL_JOBS } from "./features/settings/requiredTools.js";
import { initClock } from "./features/clock.js";
import { initUpdates, loadUpdates } from "./features/updates.js";

$$(".nav").forEach((btn) =>
  btn.addEventListener("click", () => {
    $$(".nav").forEach((b) => b.classList.toggle("active", b === btn));
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${btn.dataset.view}`));
    if (btn.dataset.view === "companies") loadCompanies();
    if (btn.dataset.view === "contacts") loadContacts();
    if (btn.dataset.view === "email") loadEmail();
    if (btn.dataset.view === "accounting") { loadBudget(); loadAccounting(); loadAskQwen(); }
    if (btn.dataset.view === "settings") { loadSettings(); checkTools(); loadAutorun(); }
  }),
);

initClock();
initRunJobs();
initHeartbeat();
initCompanies();
initContacts({ sessionEnded });
initResearch();
initEmail();
initAccounting();
initBudget();
initAskQwen();
initUpdates();
initRequiredTools({ onRecheck: loadStats });
initAutorun();
initSettingsForm({ onSaved: () => { checkTools(); loadStats(); loadMeta(); } });

api.onOutput(({ text, stream }) => output(text, stream));
api.onJobStarted(({ job }) => setRunning(job)); // jobs the automatic run starts, too
let signedIn = false;

api.onExit(({ job, code, signal }) => {
  const { ok, text } = jobExitText(job, code, signal);
  output(text, ok ? "info" : "stderr");
  setRunning(null);
  if (!signedIn) return; // a job that was running when the user signed out
  if (job === "install-postgres" && ok) return void startJob("setup"); // create the bluebook database on the new server
  if (job === "install-ollama" && ok) return void startOllamaThenPull();
  if (TOOL_JOBS.has(job) || job === "setup") {
    mirrorToToolLog(false);
    checkTools();
  }
  loadStats();
});

// Nothing loads until the user is signed in to the CRM (the main process refuses it anyway).
initAuth({
  onSignedIn: (status) => {
    signedIn = true;
    applyAccountingAccess(status?.user);
    $(".nav[data-view=run]").click();
    api.runningJob().then(setRunning);
    loadSettings().then(checkTools);
    loadStats();
    loadMeta();
    loadUpdates();
    loadHeartbeat();
  },
  onSignedOut: () => {
    signedIn = false;
    resetContacts();
    resetAccounting();
    resetAskQwen();
  },
});
start();
