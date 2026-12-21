import { describe, it, expect } from "vitest";
import { cleanAutorun, cleanSchedule, autorunSteps, launchArgs, isAutorunLaunch, launchAgentPlist, summaryText, DEFAULT_AUTORUN, DEFAULT_SCHEDULE, AUTORUN_FLAG, localDate, isoWeekday, isDue, nextRunAt, checkinStatus, checkinPayload } from "../autorun.js";

describe("cleanAutorun", () => {
  it("fills defaults and checks every field", () => {
    expect(cleanAutorun(undefined)).toEqual(DEFAULT_AUTORUN);
    expect(cleanAutorun({ startAtLogin: "yes", blueBook: false, searchLocation: "  california ", jobLimit: "-3", searchMaxPages: "2.7", contactsLimit: 999, emailLimit: "abc", extra: 1 }))
      .toEqual({ ...DEFAULT_AUTORUN, blueBook: false, searchLocation: "california", jobLimit: "", searchMaxPages: "2", contactsLimit: 200, emailLimit: "" });
    expect(cleanAutorun({ contactsLimit: 0 }).contactsLimit).toBe(20);
  });
});

describe("autorunSteps", () => {
  it("runs the three services in order", () => {
    const steps = autorunSteps({ searchLocation: "texas", searchTrades: "engineering", jobLimit: "50", emailLimit: "100" });
    expect(steps.map((s: any) => s.id)).toEqual(["search", "details", "emails", "agent", "contacts", "email"]);
    expect(steps.every((s: any) => !s.skip)).toBe(true);
    expect(steps[0].options).toEqual({ location: "texas", trades: "engineering" });
    expect(steps[1].options).toEqual({ limit: "50" });
    expect(steps[4].options).toEqual({ limit: 20, skipEdited: true });
    expect(steps[5].options).toEqual({ limit: 100 });
  });
  it("skips the search without a location and trades, and the paid API without a limit", () => {
    const steps = autorunSteps({}, { provider: "claude" });
    expect(steps.find((s: any) => s.id === "search").skip).toMatch(/location and trades/);
    expect(steps.find((s: any) => s.id === "agent").skip).toMatch(/costs money/);
    expect(autorunSteps({ jobLimit: 5 }, { provider: "claude" }).find((s: any) => s.id === "agent").skip).toBeNull();
    expect(autorunSteps({}, { provider: "claude-code" }).find((s: any) => s.id === "agent").skip).toBeNull();
  });
  it("leaves out services that are off", () => {
    expect(autorunSteps({ blueBook: false, contacts: false }).map((s: any) => s.id)).toEqual(["email"]);
    expect(autorunSteps({ blueBook: false, contacts: false, email: false })).toEqual([]);
  });
});

describe("launching at login", () => {
  it("passes the flag, and the app folder for a dev run", () => {
    expect(launchArgs({ isPackaged: true, appPath: "C:/x" })).toEqual([AUTORUN_FLAG]);
    expect(launchArgs({ isPackaged: false, appPath: "C:/dev/app" })).toEqual(["C:/dev/app", AUTORUN_FLAG]);
    expect(isAutorunLaunch(["electron", ".", "--autorun"])).toBe(true);
    expect(isAutorunLaunch(["electron", "."])).toBe(false);
  });
  it("writes a LaunchAgent that runs at load, with arguments escaped", () => {
    const plist = launchAgentPlist(["/Applications/Meritage Desktop.app/Contents/MacOS/Meritage Desktop", "--autorun"]);
    expect(plist).toContain("<key>RunAtLoad</key><true/>");
    expect(plist).toContain("<string>/Applications/Meritage Desktop.app/Contents/MacOS/Meritage Desktop</string>");
    expect(launchAgentPlist(["a&b<c>"])).toContain("<string>a&amp;b&lt;c&gt;</string>");
  });
});

describe("summaryText", () => {
  it("says how each step went", () => {
    expect(summaryText([
      { label: "Blue Book: search", status: "skipped", note: "No search location and trades set." },
      { label: "PE outreach scan", status: "done", note: "40 threads read, 1 look like outreach." },
      { label: "CRM contacts", status: "failed", note: "boom" },
    ])).toBe("Blue Book: search: skipped (No search location and trades set.)\nPE outreach scan: 40 threads read, 1 look like outreach.\nCRM contacts: failed (boom)");
  });
});

describe("cleanSchedule", () => {
  it("is off on weekdays at 7:00 by default", () => {
    expect(cleanSchedule(undefined)).toEqual(DEFAULT_SCHEDULE);
    expect(DEFAULT_SCHEDULE).toEqual({ enabled: false, days: [1, 2, 3, 4, 5], time: "07:00" });
    expect(cleanAutorun({}).schedule).toEqual(DEFAULT_SCHEDULE);
  });
  it("checks the days and the time", () => {
    expect(cleanSchedule({ enabled: true, days: [5, "1", 1, 0, 8, 2.5, 7], time: "6:30" })).toEqual({ enabled: true, days: [1, 5, 7], time: "06:30" });
    expect(cleanSchedule({ days: [], time: "25:00" })).toEqual({ enabled: false, days: [], time: "07:00" });
    expect(cleanSchedule({ enabled: "yes", time: "7am" })).toEqual(DEFAULT_SCHEDULE);
    expect(cleanAutorun({ schedule: { enabled: true, days: [6], time: "23:59" } }).schedule).toEqual({ enabled: true, days: [6], time: "23:59" });
  });
});

describe("the weekday schedule", () => {
  // Monday 21 December 2026, local time.
  const mon = (h: number, m = 0) => new Date(2026, 11, 21, h, m);
  const on = { enabled: true, days: [1, 2, 3, 4, 5], time: "07:00" };
  it("knows local dates and ISO weekdays", () => {
    expect(localDate(mon(0, 5))).toBe("2026-12-21");
    expect(isoWeekday(mon(9))).toBe(1);
    expect(isoWeekday(new Date(2026, 11, 27))).toBe(7); // Sunday
  });
  it("is due from the time on, once a day, on chosen days only", () => {
    expect(isDue(on, mon(6, 59), null)).toBe(false);
    expect(isDue(on, mon(7, 0), null)).toBe(true);
    expect(isDue(on, mon(15), "2026-12-18")).toBe(true); // catches up later in the day
    expect(isDue(on, mon(15), "2026-12-21")).toBe(false); // already ran today
    expect(isDue({ ...on, enabled: false }, mon(8), null)).toBe(false);
    expect(isDue({ ...on, days: [2] }, mon(8), null)).toBe(false);
    expect(isDue(on, new Date(2026, 11, 26, 8), null)).toBe(false); // Saturday
  });
  it("finds the next run", () => {
    expect(nextRunAt(on, mon(6), null)).toEqual(mon(7));
    expect(nextRunAt(on, mon(8), null)).toEqual(mon(8)); // due now
    expect(nextRunAt(on, mon(8), "2026-12-21")).toEqual(new Date(2026, 11, 22, 7)); // Tuesday
    expect(nextRunAt(on, new Date(2026, 11, 25, 9), "2026-12-25")).toEqual(new Date(2026, 11, 28, 7)); // Friday -> Monday
    expect(nextRunAt({ ...on, days: [1] }, mon(8), "2026-12-21")).toEqual(new Date(2026, 11, 28, 7)); // a week later
    expect(nextRunAt({ ...on, enabled: false }, mon(6), null)).toBeNull();
    expect(nextRunAt({ ...on, days: [] }, mon(6), null)).toBeNull();
  });
});

describe("checkinStatus", () => {
  const st = (...statuses: string[]) => statuses.map((status) => ({ status }));
  it("is ok when every step that ran is done", () => {
    expect(checkinStatus(st("done", "skipped", "done"))).toBe("ok");
    expect(checkinStatus(st("skipped"))).toBe("ok");
  });
  it("is failed when nothing succeeded, partial otherwise", () => {
    expect(checkinStatus(st("failed", "skipped", "stopped"))).toBe("failed");
    expect(checkinStatus(st("done", "failed"))).toBe("partial");
    expect(checkinStatus(st("done", "stopped"))).toBe("partial");
  });
  it("is failed when the run stopped before its steps", () => {
    expect(checkinStatus(st("stopped", "stopped"), "Not signed in")).toBe("failed");
    expect(checkinStatus(st("done", "stopped"), "boom")).toBe("partial");
  });
});

describe("checkinPayload", () => {
  it("follows the Orchard contract", () => {
    const metrics = { records_processed: 3, new_records: 1, emails_found: 2, verified_emails: 1 };
    const body = checkinPayload({
      startedAt: "2026-12-21T12:00:00.000Z", finishedAt: "2026-12-21T12:30:00.000Z", reason: "schedule",
      steps: [{ id: "search", label: "x", status: "done", note: "ok", result: {} }, { id: "agent", status: "failed", note: "boom" }],
    }, { host: "SMA-PC", metrics });
    expect(body).toEqual({
      job: "bluebook", status: "partial", started_at: "2026-12-21T12:00:00.000Z", finished_at: "2026-12-21T12:30:00.000Z",
      host: "SMA-PC", metrics, steps: [{ key: "search", status: "done", note: "ok" }, { key: "agent", status: "failed", note: "boom" }],
      note: "Started by: schedule.",
    });
    expect(checkinPayload({ startedAt: "2026-12-21T12:00:00Z", finishedAt: "2026-12-21T12:00:01Z", steps: [], error: "Not signed in." }, { host: "h", metrics })
      .note).toBe("Not signed in.");
  });
});
