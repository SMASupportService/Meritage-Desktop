import { describe, it, expect } from "vitest";
import { heartbeatText } from "../heartbeatText.js";

const format = (iso: string) => iso.slice(0, 16);
const job = (over = {}) => ({ key: "bluebook", name: "Blue Book", enabled: true, last_checkin_at: "2026-12-21T07:42:00Z", last_status: "ok", missed: false, expected_by: "2026-12-22T09:00:00Z", ...over });

describe("heartbeatText", () => {
  it("shows the last check-in and its status", () => {
    expect(heartbeatText({ jobs: [job()] }, { format })).toEqual({ text: "Orchard: last check-in 2026-12-21T07:42 (ok)", tone: "ok" });
    expect(heartbeatText({ jobs: [job({ last_status: "partial" })] }, { format })?.tone).toBe("partial");
    expect(heartbeatText({ jobs: [job({ last_checkin_at: null, last_status: null })] }, { format })).toEqual({ text: "Orchard: no check-in yet", tone: "" });
  });
  it("says when a run was missed", () => {
    expect(heartbeatText({ jobs: [job({ missed: true })] }, { format }))
      .toEqual({ text: "Orchard: missed run, expected by 2026-12-22T09:00; last check-in 2026-12-21T07:42 (ok)", tone: "missed" });
  });
  it("shows nothing for an older Orchard or an untracked job", () => {
    expect(heartbeatText({ jobs: [], unsupported: true })).toBeNull();
    expect(heartbeatText({ jobs: [job({ key: "other" })] })).toBeNull();
    expect(heartbeatText({ jobs: [job({ enabled: false })] })).toBeNull();
    expect(heartbeatText(null)).toBeNull();
  });
});
