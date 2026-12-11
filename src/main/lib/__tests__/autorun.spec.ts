import { describe, it, expect } from "vitest";
import { cleanAutorun, autorunSteps, launchArgs, isAutorunLaunch, launchAgentPlist, summaryText, DEFAULT_AUTORUN, AUTORUN_FLAG } from "../autorun.js";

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
