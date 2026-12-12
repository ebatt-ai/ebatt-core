/**
 * EBATT-316 Sprint 1 — truth table for deriveReadiness. Deterministic in-memory
 * cases pinning the chemistry rules + canonical missing-field ordering that
 * EBATT-317's gate and EBATT-318's UI honor.
 */
import { describe, it, expect } from "vitest";
import {
  DISCHARGE_ANCHOR_MINUTES,
  deriveReadiness,
  type AtlasProductSpecSource,
} from "@/lib/atlas/promotion-readiness";
import type {
  CurationRow,
  ProductDischargeRate,
} from "@/lib/atlas/curation-schemas";

function product(
  overrides: Partial<AtlasProductSpecSource> = {},
): AtlasProductSpecSource {
  return {
    chemistry: "vrla",
    voltage_nominal: null,
    capacity_ah: null,
    model_number: "MODEL-1",
    ...overrides,
  };
}

function curation(overrides: Partial<CurationRow> = {}): CurationRow {
  return {
    atlas_product_id: "prod-1",
    chemistry_confirmed: false,
    updated_by: "reviewer",
    updated_at: "2026-07-16T00:00:00Z",
    ...overrides,
  };
}

/**
 * EBATT-490 — one discharge-rate row. Sprint 3 made `duration_minutes`
 * load-bearing: `deriveReadiness` now reads it for the 480-minute anchor, so
 * the anchor cases below turn on the value passed here — do not treat it as
 * arbitrary. `end_voltage_vpc` and `amps` are still unread by the derivation
 * and stay realistic only to keep the fixtures honest against
 * `productDischargeRateSchema`.
 */
function rate(duration_minutes: number): ProductDischargeRate {
  return { end_voltage_vpc: 1.75, duration_minutes, amps: 100 };
}

/** EBATT-490 — `n` distinct rows, for the cases that assert discharge_row_count. */
function rates(n: number): ProductDischargeRate[] {
  return Array.from({ length: n }, (_, i) => rate(60 * (i + 1)));
}

const UNSUPPORTED = [
  "nmc",
  "lto",
  "sodium_ion",
  "flow_vanadium",
  "flow_iron",
  "other",
];

const ALL_SIX_MISSING = [
  "nominal_voltage",
  "nominal_capacity_ah",
  "cell_count",
  "length_mm",
  "width_mm",
  "height_mm",
];

describe("deriveReadiness — chemistry", () => {
  it("should report unsupported (mapped null) for every atlas chemistry without a Kt table", () => {
    for (const chem of UNSUPPORTED) {
      const r = deriveReadiness(product({ chemistry: chem }), null, []);
      expect(r.chemistry_status).toBe("unsupported");
      expect(r.chemistry_mapped).toBeNull();
    }
  });

  it("should default-map each supported chemistry and stay unconfirmed until confirmed", () => {
    const expected: Record<string, string> = {
      vrla: "VRLA",
      lifepo4: "LiFePO4",
      nickel_cadmium: "NiCd",
      lead_acid: "VLA",
    };
    for (const [chem, mapped] of Object.entries(expected)) {
      const uncurated = deriveReadiness(product({ chemistry: chem }), null, []);
      expect(uncurated.chemistry_mapped).toBe(mapped);
      expect(uncurated.chemistry_status).toBe("unconfirmed");

      const confirmed = deriveReadiness(
        product({ chemistry: chem }),
        curation({ chemistry_confirmed: true }),
        [],
      );
      expect(confirmed.chemistry_mapped).toBe(mapped);
      expect(confirmed.chemistry_status).toBe("confirmed");
    }
  });

  it("should honor a chemistry_mapped override for a supported chemistry (lead_acid → VRLA)", () => {
    const r = deriveReadiness(
      product({ chemistry: "lead_acid" }),
      curation({ chemistry_mapped: "VRLA", chemistry_confirmed: true }),
      [],
    );
    expect(r.chemistry_mapped).toBe("VRLA");
    expect(r.chemistry_status).toBe("confirmed");
  });

  it("should NOT rescue an unsupported chemistry via a chemistry_mapped override (R1)", () => {
    const r = deriveReadiness(
      product({ chemistry: "nmc" }),
      curation({ chemistry_mapped: "LiFePO4", chemistry_confirmed: true }),
      [],
    );
    expect(r.chemistry_status).toBe("unsupported");
    expect(r.chemistry_mapped).toBeNull();
  });
});

describe("deriveReadiness — spec completion", () => {
  it("should name every missing NOT NULL field in canonical order (no curation, null atlas v/c)", () => {
    const r = deriveReadiness(product({ chemistry: "vrla" }), null, []);
    expect(r.missing_fields).toEqual(ALL_SIX_MISSING);
    expect(r.specs_complete).toBe(false);
  });

  it("should resolve nominal voltage/capacity from atlas values when no corrections are present", () => {
    const r = deriveReadiness(
      product({ chemistry: "vrla", voltage_nominal: 12, capacity_ah: 100 }),
      null,
      [],
    );
    // atlas resolves v/c; the curation-only fields stay missing, proving the fallback branch.
    expect(r.missing_fields).toEqual([
      "cell_count",
      "length_mm",
      "width_mm",
      "height_mm",
    ]);
  });

  it("should flip specs_complete true when all six fields resolve (corrected v/c over null atlas)", () => {
    const r = deriveReadiness(
      product({ chemistry: "vrla", voltage_nominal: null, capacity_ah: null }),
      curation({
        corrected_nominal_voltage: 12,
        corrected_capacity_ah: 100,
        cell_count: 6,
        length_mm: 500,
        width_mm: 200,
        height_mm: 300,
      }),
      rates(5),
    );
    expect(r.specs_complete).toBe(true);
    expect(r.missing_fields).toEqual([]);
    expect(r.discharge_row_count).toBe(5);
  });
});

/**
 * EBATT-490 Sprint 2 — `deriveReadiness` now takes the rates ARRAY, so
 * `discharge_row_count` is derived from it rather than passed in alongside it.
 * These pin that derivation directly; behaviour is unchanged at every call site.
 */
describe("deriveReadiness — discharge rows", () => {
  it("should report zero discharge rows for an empty rates array", () => {
    const r = deriveReadiness(product(), null, []);
    expect(r.discharge_row_count).toBe(0);
  });

  it("should report the array length as the discharge row count", () => {
    const r = deriveReadiness(product(), null, [rate(60), rate(120), rate(240)]);
    expect(r.discharge_row_count).toBe(3);
  });
});

/**
 * EBATT-490 Sprint 3 — the advisory 480-minute anchor. ADVISORY ONLY: no gate
 * reads it (spec §2), so these pin the derivation itself, not any promote
 * decision. Every case uses explicit `rate(...)` lists rather than `rates(n)` —
 * that helper generates `60 * (i + 1)`, so `rates(8)` would silently CONTAIN a
 * 480-minute row and invert an anchor-missing expectation.
 */
describe("deriveReadiness — 480-minute anchor", () => {
  it("should report the anchor present when a rate row sits at exactly 480 minutes", () => {
    const r = deriveReadiness(product(), null, [rate(480)]);
    expect(r.discharge_anchor_480_missing).toBe(false);
  });

  it("should report the anchor missing when no row sits at 480 minutes", () => {
    const r = deriveReadiness(product(), null, [rate(60), rate(120), rate(240)]);
    expect(r.discharge_anchor_480_missing).toBe(true);
  });

  it("should report a zero-row product as trivially anchor-missing", () => {
    const r = deriveReadiness(product(), null, []);
    expect(r.discharge_anchor_480_missing).toBe(true);
    expect(r.discharge_row_count).toBe(0);
  });

  it("should report the anchor present at ANY end voltage (the check is not per-EODV)", () => {
    const r = deriveReadiness(product(), null, [
      { end_voltage_vpc: 1.6, duration_minutes: 480, amps: 90 },
      rate(60),
      rate(120),
    ]);
    expect(r.discharge_anchor_480_missing).toBe(false);
  });

  it("should NOT accept a near-miss duration — the match is exact, with no tolerance band", () => {
    const r = deriveReadiness(product(), null, [rate(479), rate(481)]);
    expect(r.discharge_anchor_480_missing).toBe(true);
  });

  it("should pin the exported anchor constant at 480 minutes", () => {
    expect(DISCHARGE_ANCHOR_MINUTES).toBe(480);
  });
});
