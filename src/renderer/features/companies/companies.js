// The Companies page: search, filter, page through and export the database.
import { api } from "../../api.js";
import { $, el, showError } from "../../shared/dom.js";
import { shortUrl, pageLabel } from "../../shared/lib/format.js";

const PAGE = 200;
let offset = 0;

function linkCell(url, label) {
  if (!url) return el("td", { className: "muted", textContent: "—" });
  const a = el("a", { href: "#", textContent: label ?? shortUrl(url) });
  a.addEventListener("click", (e) => { e.preventDefault(); api.openExternal(url); });
  return el("td", {}, a);
}

const query = () => ({ text: $("#companySearch").value, filter: $("#companyFilter").value });

export async function loadCompanies() {
  try {
    const { rows, total } = await api.companies({ ...query(), limit: PAGE, offset });
    $("#companyRows").replaceChildren(
      ...rows.map((r) => {
        const name = linkCell(r.profile_url, r.company);
        if (r.agent_confidence) name.append(el("span", { className: "tag", textContent: `agent: ${r.agent_confidence}` }));
        return el("tr", {},
          name,
          el("td", { textContent: r.city_state_zip ?? "" }),
          el("td", { className: "nowrap", textContent: r.phone ?? "" }),
          linkCell(r.website),
          el("td", { className: "emails", textContent: r.emails ?? "" }),
          el("td", { className: "trades", textContent: r.trades ?? "", title: r.trades ?? "" }));
      }),
    );
    $("#companyCount").textContent = pageLabel(offset, rows.length, total);
    $("#prevPage").disabled = offset === 0;
    $("#nextPage").disabled = offset + rows.length >= total;
    showError($("#companiesError"), null);
  } catch (e) {
    $("#companyRows").replaceChildren();
    $("#companyCount").textContent = "";
    showError($("#companiesError"), e);
  }
}

export function initCompanies() {
  let searchTimer;
  $("#companySearch").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { offset = 0; loadCompanies(); }, 250);
  });
  $("#companyFilter").addEventListener("change", () => { offset = 0; loadCompanies(); });
  $("#prevPage").addEventListener("click", () => { offset = Math.max(0, offset - PAGE); loadCompanies(); });
  $("#nextPage").addEventListener("click", () => { offset += PAGE; loadCompanies(); });
  $("#exportCsv").addEventListener("click", async () => {
    try {
      const r = await api.exportCsv(query());
      if (r) alert(`Exported ${r.count.toLocaleString()} companies to\n${r.filePath}`);
    } catch (e) {
      showError($("#companiesError"), e);
    }
  });
}
