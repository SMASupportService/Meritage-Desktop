// Fixed values and paths for the main process. Nothing here reads settings or the environment.
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");

module.exports = {
  DEFAULT_DB_URL: "postgres://postgres@localhost:5432/bluebook",
  DEFAULT_OLLAMA_HOST: "http://localhost:11434",
  DEFAULT_QWEN_MODEL: "qwen3.5:9b",
  PG_VERSION: "17",
  /**
   * The Orchard CRM environments the Contacts page can sign in to. Each address can be changed with
   * its environment variable (see .env.example); CRM_ENV picks the one the sign-in form starts on.
   */
  CRM_ENVIRONMENTS: [
    { id: "live", label: "Live", url: "https://api.orchard-crm.com", envVar: "CRM_LIVE_URL" },
    // staging.orchard-crm.com is the staging web app; its API is on staging.api.
    { id: "staging", label: "Staging", url: "https://staging.api.orchard-crm.com", envVar: "CRM_STAGING_URL" },
    { id: "development", label: "Development", url: "http://localhost:8000", envVar: "CRM_DEVELOPMENT_URL" },
  ],
  /** The compiled Blue Book scripts (scripts/build-bluebook.mjs writes them). */
  SCRIPTS_DIR: path.join(ROOT, "out", "bluebook"),
  PRELOAD: path.join(ROOT, "src", "preload.js"),
  // Windows shows .ico best (several sizes in one file); macOS and Linux use the PNG.
  APP_ICON: path.join(ROOT, "src", "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
  RENDERER_HTML: path.join(ROOT, "src", "renderer", "index.html"),
};
