// Exposes a small, fixed API to the page; the page never gets Node or Electron directly.
const { contextBridge, ipcRenderer } = require("electron");

const on = (channel) => (fn) => {
  const listener = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("api", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (s) => ipcRenderer.invoke("settings:set", s),
  getMeta: () => ipcRenderer.invoke("meta:get"),
  startJob: (job, options) => ipcRenderer.invoke("job:start", job, options),
  stopJob: () => ipcRenderer.invoke("job:stop"),
  runningJob: () => ipcRenderer.invoke("job:running"),
  stats: () => ipcRenderer.invoke("db:stats"),
  toolsStatus: () => ipcRenderer.invoke("tools:status"),
  installPostgres: (o) => ipcRenderer.invoke("tools:installPostgres", o),
  installBrew: () => ipcRenderer.invoke("tools:installBrew"),
  installOllama: () => ipcRenderer.invoke("tools:installOllama"),
  startOllama: () => ipcRenderer.invoke("tools:startOllama"),
  pullModel: () => ipcRenderer.invoke("tools:pullModel"),
  installNode: () => ipcRenderer.invoke("tools:installNode"),
  companies: (q) => ipcRenderer.invoke("db:companies", q),
  exportCsv: (q) => ipcRenderer.invoke("db:exportCsv", q),
  openExternal: (url) => ipcRenderer.invoke("shell:open", url),
  crmStatus: () => ipcRenderer.invoke("crm:status"),
  crmVerify: () => ipcRenderer.invoke("crm:verify"),
  crmLogin: (form) => ipcRenderer.invoke("crm:login", form),
  crmLogout: () => ipcRenderer.invoke("crm:logout"),
  crmSync: (o) => ipcRenderer.invoke("crm:sync", o),
  crmContacts: (q) => ipcRenderer.invoke("crm:contacts", q),
  crmContact: (id) => ipcRenderer.invoke("crm:contact", id),
  crmContactOptions: () => ipcRenderer.invoke("crm:contactOptions"),
  crmUpdateContact: (id, edited) => ipcRenderer.invoke("crm:updateContact", id, edited),
  researchStart: (o) => ipcRenderer.invoke("research:start", o),
  researchStop: () => ipcRenderer.invoke("research:stop"),
  researchStatus: () => ipcRenderer.invoke("research:status"),
  researchClear: () => ipcRenderer.invoke("research:clear"),
  researchApply: (o) => ipcRenderer.invoke("research:apply", o),
  emailStatus: (o) => ipcRenderer.invoke("email:status", o),
  emailScan: (o) => ipcRenderer.invoke("email:scan", o),
  emailStop: () => ipcRenderer.invoke("email:stop"),
  emailClear: () => ipcRenderer.invoke("email:clear"),
  emailResults: (q) => ipcRenderer.invoke("email:results", q),
  emailMessage: (uid) => ipcRenderer.invoke("email:message", uid),
  emailExportCsv: (q) => ipcRenderer.invoke("email:exportCsv", q),
  onOutput: on("job:output"),
  onExit: on("job:exit"),
  onCrmProgress: on("crm:progress"),
  onResearchUpdate: on("research:update"),
  onEmailProgress: on("email:progress"),
});
