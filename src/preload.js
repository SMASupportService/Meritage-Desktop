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
  onOutput: on("job:output"),
  onExit: on("job:exit"),
});
