import { describe, expect, it } from "vite-plus/test";

import {
  formatDayAwareTimestamp,
  formatUpcomingTimestamp,
  formatQuotaResetTimestamp,
} from "./timestampFormat";

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });
});

it("uses the selected clock for quota resets even in an English interface", () => {
  for (const [hour, time] of [
    [0, "00:27"],
    [6, "06:27"],
    [18, "18:27"],
  ] as const) {
    const iso = new Date(2026, 11, 27, hour, 27).toISOString();
    expect(formatQuotaResetTimestamp(iso, "24-hour", "en-US")).toBe("12/27, " + time);
    expect(formatQuotaResetTimestamp(iso, "24-hour", "zh-CN")).toContain(time);
  }
});
