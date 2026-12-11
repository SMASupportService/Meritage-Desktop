import { describe, it, expect } from "vitest";
import { contactFormValues } from "../contactForm.js";

describe("contactFormValues", () => {
  it("keeps standard fields as they are", () => {
    const c = { contact_name: "Ann Lee", email: "ann@x.com", phone: "1", company_name: "Co", company_position: "CEO",
      relationship_owner: "Bo", contact_type: "Client", status: "Active", details: { overview: "Hi", cell_phone: "2" } };
    const { values, filled } = contactFormValues(c);
    expect(values).toMatchObject({ contact_name: "Ann Lee", email: "ann@x.com", phone: "1", overview: "Hi", status: "Active" });
    expect(filled).toEqual([]);
  });

  it("fills a Made Market CSV row from its own field names", () => {
    const c = { contact_name: " ", email: "stevens", phone: null, source: "MADE MARKET - CSV FILE", details: {
      first_name: "Jo", middle_name: "", last_name: "Stevens", email: "stevens", email_2: "jo@firm.com",
      office_phone: "", cell_phone: "555", company: "Firm LLC", title: "Partner", owner_user: "Brian Franco", about: "Notes" } };
    const { values, filled } = contactFormValues(c);
    expect(values).toMatchObject({ contact_name: "Jo Stevens", email: "jo@firm.com", phone: "555", company_name: "Firm LLC",
      company_position: "Partner", relationship_owner: "Brian Franco", overview: "Notes" });
    expect(filled.sort()).toEqual(["company_name", "company_position", "contact_name", "email", "overview", "phone", "relationship_owner"]);
  });

  it("fills a GHL contact from camelCase names", () => {
    const { values } = contactFormValues({ contact_name: "", details: { firstName: "Al", lastName: "Ng", companyName: "Ng Co", phone: "+1 2" } });
    expect(values).toMatchObject({ contact_name: "Al Ng", company_name: "Ng Co", phone: "+1 2" });
  });

  it("keeps an invalid email when no valid one exists, and an owner object's name", () => {
    const { values, filled } = contactFormValues({ email: "stevens", relationship_owner: { name: "Bo" }, details: { relationship_owner: { name: "Bo" } } });
    expect(values.email).toBe("stevens");
    expect(values.relationship_owner).toBe("Bo");
    expect(filled).toEqual([]);
  });

  it("handles a contact without details", () => {
    expect(contactFormValues({ id: 1 }).values.contact_name).toBe("");
  });
});
