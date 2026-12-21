// Every IPC channel the renderer can call (through preload.js). Each handler calls one service
// method and returns its result; errors reach the renderer as rejected promises with the message.
const { ipcMain, BrowserWindow, shell } = require("electron");
const { applyInput, publicView } = require("./lib/settings");
const settings = require("./services/settings.service");
const jobs = require("./services/jobs.service");
const companies = require("./services/companies.service");
const budget = require("./services/budget.service");
const updater = require("./services/updater.service");
const accountingAi = require("./services/accountingAi.service");
const { toolsStatus } = require("./services/tools/tools.service");
const { installBrew } = require("./services/tools/system.service");
const { installPostgres } = require("./services/tools/postgres.service");
const { installOllama, startOllama, pullModel } = require("./services/tools/ollama.service");
const { installNode } = require("./services/tools/node.service");
const crm = require("./services/crm.service");
const research = require("./services/contactResearch.service");
const email = require("./services/email.service");
const autorun = require("./services/autorun.service");
const heartbeat = require("./services/heartbeat.service");

const ROUTES = {
  "settings:get": () => publicView(settings.get(), process.env),
  "settings:set": (_e, input) => { settings.save(applyInput(settings.get(), input)); return true; },

  "meta:get": () => jobs.loadMeta(),
  "job:start": (_e, job, options) => jobs.startJob(job, options),
  "job:stop": () => jobs.stopJob(),
  "job:running": () => jobs.runningJob(),

  "db:stats": () => companies.stats(),
  "db:companies": (_e, q) => companies.companies(q),
  "db:exportCsv": (e, q) => companies.exportCsv(BrowserWindow.fromWebContents(e.sender), q),

  "tools:status": () => toolsStatus(),
  "tools:installPostgres": (_e, o) => installPostgres(o),
  "tools:installBrew": () => installBrew(),
  "tools:installOllama": () => installOllama(),
  "tools:startOllama": () => startOllama(),
  "tools:pullModel": () => pullModel(),
  "tools:installNode": () => installNode(),

  // Orchard CRM: the token stays in crm.service; the page gets status, contacts and results.
  "crm:status": () => crm.status(),
  "crm:verify": () => crm.verify(),
  "crm:login": (_e, form) => crm.login(form),
  "crm:logout": () => crm.logout(),
  "crm:sync": (e, o) => crm.sync(o, (p) => { if (!e.sender.isDestroyed()) e.sender.send("crm:progress", p); }),
  "crm:contacts": (_e, q) => crm.contacts(q),
  "crm:contact": (_e, id) => crm.contact(id),
  "crm:contactOptions": () => crm.contactOptions(),
  "crm:updateContact": (_e, id, edited) => crm.updateContact(id, edited),
  "accounting:overview": (_e, o) => crm.billingOverview(o),
  "accounting:aiInfo": () => accountingAi.info(),
  "accounting:ask": (e, o) => accountingAi.ask(o, (t) => { if (!e.sender.isDestroyed()) e.sender.send("accounting:aiText", t); }),
  "accounting:askStop": () => accountingAi.stop(),
  "budget:list": () => budget.list(),
  "budget:picture": (_e, o) => budget.picture(o),
  "budget:saveProject": (_e, p) => budget.saveProject(p),
  "budget:deleteProject": (_e, id) => budget.deleteProject(id),
  "budget:saveExpense": (_e, x) => budget.saveExpense(x),
  "budget:deleteExpense": (_e, id) => budget.deleteExpense(id),
  "budget:exportCsv": (e) => budget.exportCsv(BrowserWindow.fromWebContents(e.sender)),

  // Contacts research agent: suggestions only; saving needs the user's approvals.
  "research:start": (_e, o) => research.start(o),
  "research:stop": () => research.stop(),
  "research:status": () => research.status(),
  "research:clear": () => research.clear(),
  "research:apply": (_e, o) => research.apply(o),

  // Email page: the claude.ai Gmail connector, through Claude Code, read-only.
  "email:status": (_e, o) => email.status(o),
  "email:scan": (_e, o) => email.start(o),
  "email:stop": () => email.stop(),
  "email:clear": () => email.clear(),
  "email:results": (_e, q) => email.results(q),
  "email:message": (_e, uid) => email.message(uid),
  "email:exportCsv": (e, q) => email.exportCsv(BrowserWindow.fromWebContents(e.sender), q),
  "email:crmContacts": () => email.crmContactList(),
  "email:addToCrm": (_e, o) => email.addToCrm(o),
  "email:exportCrmContacts": (e) => email.exportCrmContacts(BrowserWindow.fromWebContents(e.sender)),

  // Automatic run: start at login, and the services it runs (Settings page).
  "autorun:get": () => autorun.get(),
  "autorun:save": (_e, input) => autorun.save(input),
  "autorun:run": () => autorun.run({ reason: "manual" }),
  "autorun:stop": () => autorun.stop(),
  // Orchard's heartbeats (last check-in, missed runs), shown on the Run page.
  "heartbeat:refresh": () => heartbeat.refresh(),

  // New versions of the app.
  "update:status": () => updater.status(),
  "update:check": () => updater.check(),
  "update:install": (_e, o) => updater.install(o),

  // Links open in the system browser; only web addresses are allowed.
  "shell:open": (_e, url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); },
};

/** The only calls allowed before the user signs in to the CRM: everything else is locked. */
const PUBLIC = new Set(["crm:status", "crm:verify", "crm:login", "crm:logout", "shell:open", "accounting:askStop"]);

function registerIpc() {
  for (const [channel, fn] of Object.entries(ROUTES)) {
    ipcMain.handle(channel, (...args) => {
      if (!PUBLIC.has(channel) && !crm.isSignedIn()) throw new Error("Sign in to the CRM first.");
      return fn(...args);
    });
  }
}

module.exports = { registerIpc, CHANNELS: Object.keys(ROUTES) };
