/**
 * EBATT-935 Sprint 1 — the report-date helper (OD-52 c).
 *
 * Every conversion assertion injects its zone, so the suite is independent of
 * the CI runner's own `TZ` (plan T13). Render tests derive both sides from the
 * helper; only these unit cases pin literal zone output.
 */
import { describe, expect, it } from "vitest";
import {
  reportDateLabel,
  reportDateStamp,
  reportDateTimeLabel,
  reportFileStamp,
  reportTimeZone,
} from "@/lib/reports/report-date";

describe("reportDateStamp", () => {
  it("should convert an instant eastward to NZDT (UTC+13)", () => {
    expect(reportDateStamp("2026-12-08T22:30:00.000Z", "Pacific/Auckland")).toEqual({
      isoDate: "2026-12-09",
      isoDateTime: "2026-12-09 11:30",
      timeZone: "Pacific/Auckland",
      zoneSlug: "Pacific-Auckland",
      fileStamp: "2026-12-09-Pacific-Auckland",
    });
  });

  it("should keep the same instant in UTC, proving the conversion is zone-driven", () => {
    const stamp = reportDateStamp("2026-12-08T22:30:00.000Z", "UTC");
    expect(stamp.isoDate).toBe("2026-12-08");
    expect(stamp.isoDateTime).toBe("2026-12-08 22:30");
    expect(stamp.fileStamp).toBe("2026-12-08-UTC");
  });

  it("should shift westward across the date line for Los Angeles", () => {
    const stamp = reportDateStamp("2026-01-01T00:00:00.000Z", "America/Los_Angeles");
    expect(stamp.isoDate).toBe("2025-12-31");
    expect(stamp.isoDateTime).toBe("2025-12-31 16:00");
  });

  it("should follow DST (NZST, UTC+12) for a southern-winter instant", () => {
    expect(reportDateStamp("2026-06-30T22:30:00.000Z", "Pacific/Auckland").isoDateTime).toBe(
      "2026-07-01 10:30",
    );
  });

  it("should print a date-only value as stored, without shifting it", () => {
    expect(reportDateLabel("2026-01-01", "Pacific/Auckland")).toBe(
      "2026-01-01 (Pacific/Auckland)",
    );
  });

  it("should fall back to UTC for an invalid zone", () => {
    expect(reportDateStamp("2026-12-08T22:30:00.000Z", "Not/AZone").timeZone).toBe("UTC");
  });

  it("should not throw on an invalid instant and should render a well-formed stamp", () => {
    const stamp = reportDateStamp("not-a-date", "UTC");
    expect(stamp.isoDateTime).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it("should slug every slash in a multi-segment zone", () => {
    expect(reportFileStamp("2026-12-08T22:30:00.000Z", "America/Argentina/Buenos_Aires")).toBe(
      "2026-12-08-America-Argentina-Buenos_Aires",
    );
  });
});

describe("labels", () => {
  it("should name the zone in the date and datetime labels", () => {
    expect(reportDateLabel("2026-12-08T22:30:00.000Z", "Pacific/Auckland")).toBe(
      "2026-12-09 (Pacific/Auckland)",
    );
    expect(reportDateTimeLabel("2026-12-08T22:30:00.000Z", "Pacific/Auckland")).toBe(
      "2026-12-09 11:30 (Pacific/Auckland)",
    );
  });
});

describe("reportTimeZone", () => {
  it("should return the resolved zone, never an empty string", () => {
    expect(reportTimeZone()).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    );
    expect(reportTimeZone().length).toBeGreaterThan(0);
  });
});
