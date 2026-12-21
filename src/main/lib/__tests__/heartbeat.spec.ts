import { describe, it, expect } from "vitest";
import { cleanHeartbeats, missedToNotify, missedText } from "../heartbeat.js";

const job = (over = {}) => ({ key: "bluebook", name: "Blue Book", enabled: true, last_checkin_at: "2026-12-18T12:05:00Z", last_status: "ok", missed: false, expected_by: "2026-12-21T13:00:00Z", ...over });

describe("cleanHeartbeats", () => {
  it("keeps the jobs with a key and checks each field", () => {
    expect(cleanHeartbeats({ jobs: [job(), { key: " other ", missed: "yes" }, { name: "no key" }, null] })).toEqual([
      job(),
      { key: "other", name: "other", enabled: true, last_checkin_at: null, last_status: null, missed: false, expected_by: null },
    ]);
  });
  it("is empty for a missing or odd response", () => {
    expect(cleanHeartbeats(null)).toEqual([]);
    expect(cleanHeartbeats({ jobs: "x" })).toEqual([]);
  });
});

describe("missedToNotify", () => {
  it("notifies a missed, enabled job once per day", () => {
    const jobs = [job({ missed: true }), job({ key: "off", missed: true, enabled: false }), job({ key: "fine" })];
    expect(missedToNotify(jobs, {}, "2026-12-21").map((j) => j.key)).toEqual(["bluebook"]);
    expect(missedToNotify(jobs, { bluebook: "2026-12-21" }, "2026-12-21")).toEqual([]);
    expect(missedToNotify(jobs, { bluebook: "2026-12-20" }, "2026-12-21").map((j) => j.key)).toEqual(["bluebook"]);
  });
});

describe("missedText", () => {
  it("names the job", () => {
    expect(missedText(job({ missed: true })).title).toMatch(/Blue Book missed its run/);
    expect(missedText(job({ last_checkin_at: null, expected_by: null })).body).toMatch(/No check-in yet/);
  });
});
