// The app's saved settings (userData/settings.json). Keys are encrypted with the OS keychain.
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { SECRETS, PLAIN, defaultSettings } = require("../lib/settings");

const file = () => path.join(app.getPath("userData"), "settings.json");

let current = null;
const listeners = [];

function read() {
  const s = defaultSettings();
  try {
    const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
    Object.assign(s, saved);
    delete s.bluebookPath; // older versions ran an outside Blue Book folder
    for (const k of SECRETS) {
      if (saved[`${k}Enc`]) s[k] = safeStorage.decryptString(Buffer.from(saved[`${k}Enc`], "base64"));
    }
  } catch { /* first run or unreadable: use defaults */ }
  for (const k of SECRETS) delete s[`${k}Enc`];
  return s;
}

/** The current settings, read from disk the first time. */
function get() {
  current ??= read();
  return current;
}

function save(s) {
  const out = Object.fromEntries(PLAIN.map((k) => [k, s[k]]));
  for (const k of SECRETS) {
    if (!s[k]) continue;
    if (!safeStorage.isEncryptionAvailable()) throw new Error("OS encryption is unavailable; set the key in your environment instead.");
    out[`${k}Enc`] = safeStorage.encryptString(s[k]).toString("base64");
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(out, null, 2));
  current = read();
  for (const fn of listeners) fn(current);
}

/** Calls fn after every save (e.g. to reconnect to a changed database). */
const onSave = (fn) => listeners.push(fn);

module.exports = { get, save, onSave };
