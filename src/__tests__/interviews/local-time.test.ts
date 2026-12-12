/**
 * EBATT-838 (#2686) SPEC §5 sprint 1 cases 1-5: the shared stored-stamp formatter.
 *
 * Every case passes an explicit `timeZone`, so the assertions are the same on any runner zone; the
 * `en-NZ` zone-name table is fixed inside the module. `localDayText`'s positive control exercises the
 * function moved out of `InterviewStatus.tsx` (EBATT-835) directly.
 */
import { describe, expect, it } from "vitest";
import { localDateTimeText, localDayText } from "@/lib/interviews/local-time";

const AUCKLAND = "Pacific/Auckland";

describe("EBATT-838 — local-time formatter", () => {
  it("case 1: renders a zone-less D1 stamp as Pacific/Auckland daylight time", () => {
    expect(localDateTimeText("2026-12-01 00:23:23", AUCKLAND)).toBe("2026-12-01 13:23:23 NZDT");
  });

  it("case 2: reads Z and an explicit offset as the same instant, never doubling the offset", () => {
    const zulu = localDateTimeText("2026-12-01T00:23:23Z", AUCKLAND);
    const offset = localDateTimeText("2026-12-01T13:23:23+13:00", AUCKLAND);
    expect(zulu).toBe("2026-12-01 13:23:23 NZDT");
    expect(offset).toBe(zulu);
  });

  it("case 3: renders Pacific/Auckland standard time in July", () => {
    expect(localDateTimeText("2026-07-01 00:23:23", AUCKLAND)).toBe("2026-07-01 12:23:23 NZST");
  });

  it("case 4: names UTC and rolls the date over into the local day", () => {
    expect(localDateTimeText("2026-12-01 00:23:23", "UTC")).toBe("2026-12-01 00:23:23 UTC");
    expect(localDateTimeText("2026-11-30 20:00:00", AUCKLAND)).toBe("2026-12-01 09:00:00 NZDT");
  });

  it("case 5: returns an unreadable value unchanged and never renders NaN or undefined", () => {
    expect(localDateTimeText("")).toBe("");
    expect(localDateTimeText("not-a-date")).toBe("not-a-date");
    for (const value of ["", "not-a-date"]) {
      const text = localDateTimeText(value);
      expect(text).not.toContain("NaN");
      expect(text).not.toContain("undefined");
    }
  });

  it("positive control: localDayText keeps the shipped YYYY-MM-DD shape in the local zone", () => {
    expect(localDayText("2026-11-30 20:00:00", AUCKLAND)).toBe("2026-12-01");
    expect(localDayText("2026-11-30 20:00:00", "UTC")).toBe("2026-11-30");
    expect(localDayText("not-a-date")).toBe("not-a-date");
  });
});
