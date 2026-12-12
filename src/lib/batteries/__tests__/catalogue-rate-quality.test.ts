/**
 * EBATT-976 Sprint 1 — the pure catalogue-rate data-quality predicate.
 * Spec §5 test cases 1–5: the threshold, the chemistry and duration gates, the
 * worst-row detail, and the ignored inputs.
 */
import { describe, it, expect } from "vitest";
import {
  assessCatalogueRateQuality,
  CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY,
  CATALOGUE_RATE_MAX_IMPLIED_RATIO,
  CATALOGUE_RATE_MAX_JUDGED_DURATION_MINUTES,
  type CatalogueRateQuality,
} from "@/lib/batteries/catalogue-rate-quality";

type Chemistry = "VRLA" | "VLA" | "NiCd" | "LiFePO4";

const battery = (chemistry: Chemistry, nominal_capacity_ah: number) => ({
  chemistry,
  nominal_capacity_ah,
});

describe("1 — a VRLA battery whose 480-minute row implies 2.16x its capacity is flagged", () => {
  it("returns the exact code and detail for the T1-shaped 350 Ah row", () => {
    const result = assessCatalogueRateQuality(battery("VRLA", 350), {
      "1.85": { "1": 200, "60": 180, "480": 94.5 },
    });
    expect(result).toEqual<CatalogueRateQuality>({
      code: CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY,
      detail:
        "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min.",
    });
    expect(result?.code).toBe("catalogue_rate_exceeds_rated_capacity");
  });
});

describe("2 — the threshold is strict `>` at exactly 1.1x", () => {
  it("does not flag a 600-minute row implying exactly 110 Ah (1.1x) from a 100 Ah battery", () => {
    expect(CATALOGUE_RATE_MAX_IMPLIED_RATIO).toBe(1.1);
    expect(assessCatalogueRateQuality(battery("VRLA", 100), { "1.85": { "600": 11 } })).toBeNull();
  });

  it("flags 11.01 A at 600 minutes from a 100 Ah battery", () => {
    expect(assessCatalogueRateQuality(battery("VRLA", 100), { "1.85": { "600": 11.01 } })).not.toBeNull();
  });
});

describe("3 — only rows of 600 minutes or less are judged", () => {
  it("ignores a 601-minute row implying 2x", () => {
    expect(CATALOGUE_RATE_MAX_JUDGED_DURATION_MINUTES).toBe(600);
    expect(assessCatalogueRateQuality(battery("VRLA", 100), { "1.85": { "601": 20 } })).toBeNull();
  });

  it("flags a 600-minute row implying 1.2x and names that row even when a worse 601-minute row exists", () => {
    const result = assessCatalogueRateQuality(battery("VRLA", 100), {
      "1.85": { "601": 300, "600": 12 },
    });
    expect(result).not.toBeNull();
    expect(result?.detail).toContain("at 600 min");
    expect(result?.detail).not.toContain("601");
  });
});

describe("4 — chemistry gate: lead-acid only", () => {
  it("flags VLA at 1.2x", () => {
    expect(assessCatalogueRateQuality(battery("VLA", 100), { "1.85": { "60": 120 } })).not.toBeNull();
  });

  it("does not flag NiCd at 1.2x", () => {
    expect(assessCatalogueRateQuality(battery("NiCd", 100), { "1.85": { "60": 120 } })).toBeNull();
  });

  it("does not flag LiFePO4 at 2x", () => {
    expect(assessCatalogueRateQuality(battery("LiFePO4", 100), { "1.85": { "60": 200 } })).toBeNull();
  });
});

describe("5 — end voltages, worst row and ignored inputs", () => {
  it("counts a flagged row at any end voltage even when another map is clean", () => {
    const result = assessCatalogueRateQuality(battery("VRLA", 100), {
      "1.80": { "60": 120 },
      "1.75": { "60": 50 },
    });
    expect(result).not.toBeNull();
    expect(result?.detail).toContain("120.0 Ah");
  });

  it("names the worst implied row when more than one trips", () => {
    const result = assessCatalogueRateQuality(battery("VRLA", 100), {
      "1.85": { "30": 250, "60": 120 },
    });
    expect(result?.detail).toContain("125.0 Ah");
    expect(result?.detail).toContain("at 30 min");
  });

  it("ignores empty rates, a non-positive capacity, non-positive amps and a non-numeric duration", () => {
    expect(assessCatalogueRateQuality(battery("VRLA", 100), {})).toBeNull();
    expect(assessCatalogueRateQuality(battery("VRLA", 0), { "1.85": { "60": 500 } })).toBeNull();
    expect(assessCatalogueRateQuality(battery("VRLA", -100), { "1.85": { "60": 500 } })).toBeNull();
    expect(assessCatalogueRateQuality(battery("VRLA", 100), { "1.85": { "60": 0 } })).toBeNull();
    expect(assessCatalogueRateQuality(battery("VRLA", 100), { "1.85": { "60": -100 } })).toBeNull();
    expect(
      assessCatalogueRateQuality(battery("VRLA", 100), {
        "1.85": { abc: 500, "60": 50 },
      }),
    ).toBeNull();
  });
});
