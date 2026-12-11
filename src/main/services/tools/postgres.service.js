// PostgreSQL: is it installed, can the app sign in, and installing it.
const fs = require("node:fs");
const path = require("node:path");
const pg = require("pg");
const { DEFAULT_DB_URL, PG_VERSION } = require("../../config");
const { checkPgPassword, localPgUrl } = require("../../lib/tools");
const settings = require("../settings.service");
const { runProcess } = require("../jobs.service");
const { findBrew, brewEnv, wingetInstall } = require("./system.service");

/** Where a PostgreSQL server is installed on this machine, or null. */
function findPostgres() {
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  if (process.platform === "win32") {
    const root = path.join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL");
    const versions = exists(root) ? fs.readdirSync(root).filter((v) => exists(path.join(root, v, "bin", "postgres.exe"))) : [];
    return versions.length ? `PostgreSQL ${versions.sort((a, b) => b - a)[0]}` : null;
  }
  if (process.platform === "darwin") {
    if (exists("/Applications/Postgres.app")) return "Postgres.app";
    for (const prefix of ["/opt/homebrew/opt", "/usr/local/opt"]) {
      const kegs = exists(prefix) ? fs.readdirSync(prefix).filter((k) => /^postgresql(@\d+)?$/.test(k)) : [];
      if (kegs.length) return `Homebrew ${kegs.sort().at(-1)}`;
    }
  }
  return null;
}

/** Can the server in the connection string be reached and signed in to? Uses its "postgres" database. */
async function pingServer() {
  const url = new URL(settings.get().databaseUrl || DEFAULT_DB_URL);
  url.pathname = "/postgres";
  const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  try {
    await client.connect();
    return { reachable: true };
  } catch (e) {
    if (e.code === "28P01" || e.code === "28000") return { reachable: true, authError: e.message };
    return { reachable: false };
  } finally {
    client.end().catch(() => {});
  }
}

/** Installs PostgreSQL with winget (Windows) or Homebrew (Mac), output going to the log. */
function installPostgres({ password } = {}) {
  if (findPostgres()) throw new Error("PostgreSQL is already installed.");
  if (process.platform === "win32") {
    checkPgPassword(password);
    const args = [...wingetInstall(`PostgreSQL.PostgreSQL.${PG_VERSION}`), "--override"];
    const override = `--mode unattended --unattendedmodeui minimal --serverport 5432 --superpassword ${password}`;
    // Point the app at the new server. Saved now so the password isn't lost if the window closes mid-install.
    settings.save({ ...settings.get(), databaseUrl: localPgUrl(password) });
    return runProcess("install-postgres", "winget", [...args, override], {},
      `winget ${args.join(" ")} "${override.replace(password, "********")}"\n` +
        "Windows will ask for permission to install. This takes a few minutes.");
  }
  if (process.platform === "darwin") {
    const brew = findBrew();
    if (!brew) throw new Error("Homebrew is needed first.");
    // The app connects as "postgres"; Homebrew names its superuser after the Mac user, so add that role.
    const script = [
      "set -e",
      `B="${brew}"`,
      `"$B" install postgresql@${PG_VERSION}`,
      `"$B" services start postgresql@${PG_VERSION}`,
      `P="$("$B" --prefix postgresql@${PG_VERSION})/bin"`,
      'for i in $(seq 1 30); do "$P/pg_isready" -q && break; sleep 1; done',
      `"$P/psql" -d postgres -tAc "select 1 from pg_roles where rolname = 'postgres'" | grep -q 1 || "$P/createuser" -s postgres`,
      'echo "PostgreSQL is installed and running."',
    ].join("\n");
    return runProcess("install-postgres", "/bin/sh", ["-c", script], { env: brewEnv(brew) },
      `brew install postgresql@${PG_VERSION} && brew services start postgresql@${PG_VERSION}`);
  }
  throw new Error("Install PostgreSQL with your system's package manager.");
}

module.exports = { findPostgres, pingServer, installPostgres };
