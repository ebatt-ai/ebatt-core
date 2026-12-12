/**
 * EBATT-455 Sprint 4 — pins the seed fixture's classification and the
 * cap-bites arithmetic RA-1 depends on (plan §3.1, §4.1).
 */
import { describe, it, expect, vi } from "vitest";

// kt-factors.ts carries `import 'server-only'` — MUST mock before import
// (precedent: ieee485-long-end-clamp.test.ts:17).
vi.mock("server-only", () => ({}));

import { classifyRateSeries } from "@/lib/batteries/discharge-provenance";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { FIXTURE } from "../../../scripts/seed-ebatt-455-datasheet-e2e";

function toGroup(rows: readonly { durationMinutes: number; amps: number }[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [String(r.durationMinutes), r.amps]));
}

describe("EBATT-455 seed fixture classification", () => {
  it("classifies the measured fixture as measured", () => {
    expect(classifyRateSeries(toGroup(FIXTURE.measured.rows)).provenance).toBe("measured");
  });

  it("classifies the synthetic fixture as derived, not just non-measured", () => {
    expect(classifyRateSeries(toGroup(FIXTURE.synthetic.rows)).provenance).toBe("derived");
  });

  it("carries the measured fixture's 480-minute anchor row (gate 4's dependency)", () => {
    expect(FIXTURE.measured.rows.some((r) => r.durationMinutes === 480)).toBe(true);
  });

  it("caps every measured fraction at or below the shipped Kt, strictly below at 180", () => {
    const vrla = CAPACITY_RATING_FACTORS.vrla;
    const anchor = FIXTURE.measured.rows.find((r) => r.durationMinutes === 480)!;
    for (const row of FIXTURE.measured.rows) {
      const fraction = (row.amps * row.durationMinutes) / (anchor.amps * anchor.durationMinutes);
      if (row.durationMinutes === 480) {
        expect(fraction).toBe(1.0);
      } else {
        expect(fraction).toBeLessThanOrEqual(vrla[row.durationMinutes]);
      }
      if (row.durationMinutes === 180) {
        expect(fraction).toBeLessThan(vrla[180]);
      }
    }
  });
});
