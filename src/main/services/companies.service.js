// Reads the Blue Book database for the Run jobs counts and the Companies page.
const { dialog } = require("electron");
const fs = require("node:fs");
const pg = require("pg");
const { DEFAULT_DB_URL } = require("../config");
const { companyQuery, pageOf, toCsv, friendlyDbError } = require("../lib/companies");
const settings = require("./settings.service");

let pool = null;
function db() {
  pool ??= new pg.Pool({ connectionString: settings.get().databaseUrl || DEFAULT_DB_URL, max: 3 });
  return pool;
}
/** Closes the pool; the next query reconnects with the current settings. */
function resetPool() {
  pool?.end().catch(() => {});
  pool = null;
}
settings.onSave(resetPool);

/** Runs fn, rewording database errors the user can fix. */
async function friendly(fn) {
  try {
    return await fn();
  } catch (e) {
    throw friendlyDbError(e);
  }
}

async function hasColumn(name) {
  const r = await db().query(
    "SELECT 1 FROM information_schema.columns WHERE table_name = 'companies' AND column_name = $1", [name]);
  return r.rowCount > 0;
}

/** Counts for the Run jobs tiles: totals and what each step still has to do. */
const stats = () => friendly(async () => {
  const agent = await hasColumn("agent_checked_at");
  const r = await db().query(`
    SELECT count(*)::int AS total,
           count(website)::int AS with_website,
           count(emails)::int AS with_emails,
           count(*) FILTER (WHERE details_checked_at IS NULL)::int AS details_pending,
           count(*) FILTER (WHERE website IS NOT NULL AND emails_checked_at IS NULL)::int AS emails_pending,
           count(*) FILTER (WHERE details_checked_at IS NOT NULL
                             AND (website IS NULL OR (emails IS NULL AND emails_checked_at IS NOT NULL))
                             ${agent ? "AND agent_checked_at IS NULL" : ""})::int AS agent_pending
    FROM companies`);
  return r.rows[0];
});

/** One page of companies matching the search and filter, with the total count. */
const companies = (q) => friendly(async () => {
  const { sql, params } = companyQuery(q, await hasColumn("agent_confidence"));
  const { limit, offset } = pageOf(q);
  const [rows, count] = await Promise.all([
    db().query(`${sql} LIMIT ${limit} OFFSET ${offset}`, params),
    db().query(`SELECT count(*)::int AS n FROM (${sql}) x`, params),
  ]);
  return { rows: rows.rows, total: count.rows[0].n };
});

/** Asks where to save, then writes every matching company to a CSV file. */
async function exportCsv(win, q) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: `bluebook-companies-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return null;
  return friendly(async () => {
    const { sql, params } = companyQuery(q, await hasColumn("agent_confidence"));
    const { rows } = await db().query(sql, params);
    fs.writeFileSync(filePath, toCsv(rows));
    return { filePath, count: rows.length };
  });
}

module.exports = { stats, companies, exportCsv, resetPool };
