// Pure rules for the Companies page: the list query, CSV output and database error messages.

const FILTERS = {
  all: "",
  email: "AND c.emails IS NOT NULL",
  "no-email": "AND c.emails IS NULL",
  "no-website": "AND c.website IS NULL",
};

/** The companies list query. `agent` says whether the agent's columns exist yet. */
function companyQuery({ text = "", filter = "all" }, agent) {
  const where = `WHERE ($1 = '' OR c.company ILIKE $1 OR c.city_state_zip ILIKE $1 OR c.emails ILIKE $1 OR c.website ILIKE $1)
                 ${FILTERS[filter] ?? ""}`;
  const sql = `
    SELECT c.proview_id, c.company, c.city_state_zip, c.phone, c.website, c.emails, c.profile_url,
           ${agent ? "c.agent_confidence" : "NULL AS agent_confidence"},
           (SELECT string_agg(t.trade_name, ', ' ORDER BY t.trade_name) FROM company_trades t
             WHERE t.proview_id = c.proview_id) AS trades
    FROM companies c ${where}
    ORDER BY c.company`;
  return { sql, params: [text.trim() ? `%${text.trim()}%` : ""] };
}

/** One page: at most 500 rows, 200 by default. */
const pageOf = (q) => ({
  limit: Math.min(500, Math.max(1, Number(q.limit) || 200)),
  offset: Math.max(0, Number(q.offset) || 0),
});

const CSV_COLUMNS = ["company", "city_state_zip", "phone", "website", "emails", "trades", "agent_confidence", "profile_url", "proview_id"];

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text with a byte-order mark, so Excel reads it as UTF-8. */
const toCsv = (rows, cols = CSV_COLUMNS) =>
  "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n");

/** A database error worded for the user, for the cases they can fix. */
function friendlyDbError(e) {
  if (e.code === "3D000" || e.code === "42P01") return new Error('The database or its tables do not exist yet. Run "Set up database" first.');
  if (e.code === "ECONNREFUSED") return new Error("Cannot reach PostgreSQL. Check that the server is running and the connection string in Settings.");
  return e;
}

module.exports = { FILTERS, companyQuery, pageOf, CSV_COLUMNS, csvCell, toCsv, friendlyDbError };
