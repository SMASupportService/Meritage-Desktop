// Values for the Edit contact form. Imported contacts keep their data under the
// field names of the source they came from (a Made Market CSV row, a GHL
// contact), so a blank standard field is filled from those names. Pure: no DOM.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (v) => (v == null || typeof v === "object" ? "" : String(v).trim());

/** The first non-blank value among `keys` of `obj`. */
const first = (obj, keys) => {
  for (const k of keys) {
    const v = text(obj?.[k]);
    if (v) return v;
  }
  return "";
};

const joined = (...parts) => parts.map(text).filter(Boolean).join(" ");

/** Where each form field can be found in a contact's raw data, best first. */
const FALLBACKS = {
  contact_name: (d) =>
    first(d, ["contact_name", "contactName", "name", "full_name"]) ||
    joined(d.first_name, d.middle_name, d.last_name) ||
    joined(d.firstName, d.lastName) ||
    first(d, ["goes_by"]),
  email: (d) => ["email", "email_2", "email_3", "email2", "email3"].map((k) => text(d[k])).find((v) => EMAIL.test(v)) ?? "",
  phone: (d) => first(d, ["phone", "cell_phone", "mobile_phone", "office_phone", "office_main_phone", "direct_phone", "other_phone", "home_phone"]),
  company_name: (d) => first(d, ["company_name", "companyName", "company", "firm_name", "firm"]),
  company_position: (d) => first(d, ["company_position", "title", "individual_title", "job_title", "position"]),
  relationship_owner: (d) => text(d.relationship_owner?.name) || first(d, ["relationship_owner", "owner_user", "owner"]),
  overview: (d) => first(d, ["overview", "about", "notes", "description"]),
  contact_type: (d) => first(d, ["contact_type"]),
  status: (d) => first(d, ["status"]),
};

export const FORM_FIELDS = Object.keys(FALLBACKS);

/**
 * The form's values for contact `c`, and which of them came from the contact's
 * raw data rather than its standard fields (those count as edits on Save).
 * @returns {{ values: Record<string,string>, filled: string[] }}
 */
export function contactFormValues(c) {
  const details = c?.details && typeof c.details === "object" ? c.details : {};
  const values = {};
  const filled = [];
  for (const [k, find] of Object.entries(FALLBACKS)) {
    const raw = k === "overview" ? details.overview : c?.[k];
    const own = text(raw?.name ?? raw); // relationship_owner may be a {name} object
    const ok = k === "email" ? EMAIL.test(own) : !!own;
    const found = ok ? "" : find(details);
    values[k] = found || own;
    if (found && found !== own) filled.push(k);
  }
  return { values, filled };
}
