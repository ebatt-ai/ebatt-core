/**
 * match-differences unit tests (EBATT-686 Sprint 2, plan cases 1–5). Client-safe module:
 * no `server-only` mock. Fixtures default to a fresh, non-custodian publisher row.
 */
import { describe, expect, it } from "vitest";
import type { MatchDesignPick, MatchRequirement } from "../match-types";
import type { DcSystemCandidateRow } from "../types";
import { buildMatchDifferences, comparePrices, enclosureFitsRoom } from "../match-differences";

function makeCandidateRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 1001,
    battery_voltage: 48,
    charger_amps: 50,
    battery_capacity_amp_hours: 600,
    charger_enclosure_height_mm: 1800,
    charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: 600,
    charger_enclosure_description: "Freestanding charger cubicle",
    battery_enclosure_height_mm: 1400,
    battery_enclosure_width_mm: 800,
    battery_enclosure_depth_mm: 700,
    battery_enclosure_description: "Two-tier battery cabinet",
    charger_input_supply: 415,
    charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 63,
    vendor_description: "Kereru Power",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.352100, 103.819800",
    total_price: 9000,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2025",
    created_at: "2026-07-09T00:00:00Z",
    publisher_org_id: "org_kereru",
    manufacturer_id: 15,
    system_code: null,
    version: 1,
    row_version: 1,
    status: "published",
    published_at: "2026-07-09T00:00:00Z",
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    market_countries: null,
    price_minor: 900000,
    publisher_name: "Kereru Power",
    brand_name: "Kereru Power",
    ...overrides,
  };
}

const REQUIREMENT: MatchRequirement = {
  source: "dcsc",
  nominalBatteryVoltage: 48,
  optimumBatteryCapacityAh: 600,
  optimumChargerContinuousRatingA: 50,
  upperTolerance: 1.25,
  ratingBasis: null,
  capacityComputedAtEndVoltage: null,
  anyPeriodAtEndVoltage: null,
};

function makePick(overrides: Partial<MatchDesignPick> = {}): MatchDesignPick {
  return {
    systemId: 9999,
    price: { amount: 10000, currency: "USD" },
    chargerEnclosureMm: "1800 × 600 × 600 mm",
    batteryEnclosureMm: "1400 × 800 × 700 mm",
    publisherName: "Kereru Power",
    publisherOrgId: "org_kereru",
    dataVintage: "2025",
    ...overrides,
  };
}

describe("buildMatchDifferences", () => {
  it("should report only the Ah difference when there is no pick", () => {
    const row = makeCandidateRow({ battery_capacity_amp_hours: 700, charger_amps: 50 });
    expect(buildMatchDifferences(REQUIREMENT, row, null)).toEqual([
      { field: "batteryCapacityAh", project: 600, match: 700 },
    ]);
  });

  it("should omit the charger difference when the requirement has no charger rating", () => {
    const requirement = { ...REQUIREMENT, optimumChargerContinuousRatingA: null };
    const row = makeCandidateRow({ battery_capacity_amp_hours: 600, charger_amps: 63 });
    expect(buildMatchDifferences(requirement, row, null)).toEqual([]);
  });

  it("should list pick differences in the §2.4 order and leave equal fields out", () => {
    const row = makeCandidateRow({
      battery_capacity_amp_hours: 700,
      charger_amps: 55,
      charger_enclosure_height_mm: 1800,
      charger_enclosure_width_mm: 600,
      charger_enclosure_depth_mm: 600,
      battery_enclosure_height_mm: 1400,
      battery_enclosure_width_mm: 800,
      battery_enclosure_depth_mm: 700,
      publisher_name: "Kereru Power",
    });
    const pick = makePick({
      chargerEnclosureMm: "2000 × 600 × 600 mm",
      batteryEnclosureMm: "1400 × 800 × 700 mm",
      publisherName: "Eltek",
    });
    expect(buildMatchDifferences(REQUIREMENT, row, pick)).toEqual([
      { field: "batteryCapacityAh", project: 600, match: 700 },
      { field: "chargerAmps", project: 50, match: 55 },
      { field: "chargerEnclosureMm", project: "2000 × 600 × 600 mm", match: "1800 × 600 × 600 mm" },
      { field: "publisher", project: "Eltek", match: "Kereru Power" },
    ]);
  });

  it("should render a 0×0×0 row enclosure as No battery cabinet (A4)", () => {
    const row = makeCandidateRow({
      battery_enclosure_height_mm: 0,
      battery_enclosure_width_mm: 0,
      battery_enclosure_depth_mm: 0,
    });
    const differences = buildMatchDifferences(REQUIREMENT, row, makePick());
    expect(differences).toEqual([
      { field: "batteryEnclosureMm", project: "1400 × 800 × 700 mm", match: "No battery cabinet" },
    ]);
  });
});

describe("comparePrices", () => {
  it("should compare prices only when both exist in one currency", () => {
    const pick = makePick({ price: { amount: 10000, currency: "USD" } });
    expect(comparePrices(pick, { amount: 9000, currency: "USD" })).toEqual({
      currency: "USD",
      projectPrice: 10000,
      matchPrice: 9000,
      lower: true,
    });
    expect(comparePrices(pick, { amount: 11000, currency: "USD" })?.lower).toBe(false);
    expect(comparePrices(makePick({ price: { amount: 10000, currency: "AUD" } }), {
      amount: 9000,
      currency: "USD",
    })).toBeNull();
    expect(comparePrices(pick, null)).toBeNull();
    expect(comparePrices(makePick({ price: null }), { amount: 9000, currency: "USD" })).toBeNull();
    expect(comparePrices(null, { amount: 9000, currency: "USD" })).toBeNull();
  });
});

describe("enclosureFitsRoom", () => {
  const room = { lengthM: 2, widthM: 1, heightM: null };
  const charger = (depth: number, height = 2000): Partial<DcSystemCandidateRow> => ({
    charger_enclosure_height_mm: height,
    charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: depth,
  });
  const noCabinet: Partial<DcSystemCandidateRow> = {
    battery_enclosure_height_mm: 0,
    battery_enclosure_width_mm: 0,
    battery_enclosure_depth_mm: 0,
  };

  it("should fit an enclosure rotated onto the room footprint", () => {
    expect(enclosureFitsRoom(makeCandidateRow({ ...charger(1500), ...noCabinet }), room)).toBe(true);
  });

  it("should not fit an enclosure deeper than either room side", () => {
    expect(enclosureFitsRoom(makeCandidateRow({ ...charger(2500), ...noCabinet }), room)).toBe(false);
  });

  it("should ignore a 0×0×0 battery enclosure when the charger fits", () => {
    const row = makeCandidateRow({ ...charger(600), ...noCabinet });
    expect(enclosureFitsRoom(row, room)).toBe(true);
  });

  it("should not fit an enclosure taller than a known room height", () => {
    const row = makeCandidateRow({ ...charger(600, 2100), ...noCabinet });
    expect(enclosureFitsRoom(row, { ...room, heightM: 2.0 })).toBe(false);
  });

  it("should return null without a room footprint", () => {
    const row = makeCandidateRow();
    expect(enclosureFitsRoom(row, { ...room, lengthM: null })).toBeNull();
    expect(enclosureFitsRoom(row, { ...room, widthM: null })).toBeNull();
  });
});
