import { describe, it, expect } from "vitest";
import {
  isFiniteNumber,
  isPeriod,
  lastCompleteMonth,
  periodLabel,
  toIsoUtc,
} from "@/lib/statements/period";

describe("lastCompleteMonth", () => {
  it("returns the previous UTC month across the year boundary", () => {
    expect(lastCompleteMonth(new Date("2026-12-04T00:00:00Z"))).toBe("2026-11");
    expect(lastCompleteMonth(new Date("2026-01-15T00:00:00Z"))).toBe("2025-12");
  });

  it("returns the previous month on the first and last day of a month", () => {
    expect(lastCompleteMonth(new Date("2026-03-01T00:00:00Z"))).toBe("2026-02");
    expect(lastCompleteMonth(new Date("2026-03-31T23:59:00Z"))).toBe("2026-02");
  });
});

describe("periodLabel", () => {
  it("renders the UTC month and year", () => {
    expect(periodLabel("2026-11")).toBe("November 2026");
    expect(periodLabel("2026-01")).toBe("January 2026");
  });
});

describe("isPeriod", () => {
  it("accepts YYYY-MM months", () => {
    expect(isPeriod("2026-01")).toBe(true);
    expect(isPeriod("2026-12")).toBe(true);
  });

  it("rejects an out-of-range month and malformed values", () => {
    expect(isPeriod("2026-13")).toBe(false);
    expect(isPeriod("2026-1")).toBe(false);
    expect(isPeriod("2026-11-01")).toBe(false);
    expect(isPeriod("")).toBe(false);
  });
});

describe("toIsoUtc", () => {
  it("normalises a space-separated timestamp to ISO-8601 UTC", () => {
    expect(toIsoUtc("2025-11-15 10:00:00")).toBe("2025-11-15T10:00:00.000Z");
  });

  it("normalises unix seconds to the same instant", () => {
    expect(toIsoUtc(1763200800)).toBe("2025-11-15T10:00:00.000Z");
  });

  it("returns an ISO input unchanged in instant and format", () => {
    expect(toIsoUtc("2025-11-15T10:00:00Z")).toBe("2025-11-15T10:00:00.000Z");
  });

  it("returns an unparseable input unchanged (deliberate fallback, not a throw)", () => {
    expect(toIsoUtc("not-a-date")).toBe("not-a-date");
  });
});

describe("isFiniteNumber", () => {
  it("accepts finite numbers including zero", () => {
    expect(isFiniteNumber(1)).toBe(true);
    expect(isFiniteNumber(0)).toBe(true);
  });

  it("rejects non-finite and non-number values", () => {
    expect(isFiniteNumber(NaN)).toBe(false);
    expect(isFiniteNumber(Infinity)).toBe(false);
    expect(isFiniteNumber(null)).toBe(false);
    expect(isFiniteNumber("1")).toBe(false);
  });
});
