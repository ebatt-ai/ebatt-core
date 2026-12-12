/**
 * EBATT-670 Sprint 3: decorateRecommendation unit tests.
 * The decorator is shared by POST /api/v1/dc-systems/recommend and the
 * configureDcSystem AI tool (spec §4.3), so these cases pin the whole payload
 * shape, both null paths and the loud missing-row failure.
 */
import { describe, it, expect } from "vitest";
import { decorateRecommendation } from "../recommend-payload";
import type { DcSystemCandidateRow } from "../types";
import type { DcRecommendedSystem } from "@/lib/calculations/shared/dc-system-types";

/** Seeded custodian Eltek row shape (0064 + the 0090 backfill). */
function makeCandidateRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 12622,
    battery_voltage: 48,
    charger_amps: 200,
    battery_capacity_amp_hours: 1000,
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
    vendor_description: "Eltek",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.352100, 103.819800",
    total_price: 50000,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2019-2020",
    created_at: "2026-07-09T00:00:00Z",
    publisher_org_id: "org_ebatt",
    manufacturer_id: 15,
    system_code: null,
    version: 1,
    status: "published",
    published_at: "2026-07-09T00:00:00Z",
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    market_countries: null,
    price_minor: 5000000,
    row_version: 1,
    publisher_name: "eBatt.ai",
    brand_name: "Eltek",
    ...overrides,
  };
}

/** The engine receives catalog rows, not D1 rows; one id is all the decorator reads. */
function makeRecommendation(id: number): DcRecommendedSystem {
  const system = {
    id,
    batteryVoltage: 48,
    chargerAmps: 200,
    batteryCapacityAmpHours: 1000,
    chargerEnclosureHeightMm: 1800,
    chargerEnclosureWidthMm: 600,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Freestanding charger cubicle",
    batteryEnclosureHeightMm: 1400,
    batteryEnclosureWidthMm: 800,
    batteryEnclosureDepthMm: 700,
    batteryEnclosureDescription: "Two-tier battery cabinet",
    chargerInputSupply: 415,
    chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 63,
    vendorDescription: "Eltek",
    countryOfOrigin: "Singapore",
    originLatitudeDeg: 1.3521,
    originLongitudeDeg: 103.8198,
    totalPrice: 50000,
    currencyType: "USD",
  };
  return {
    system,
    surplusChargingCapacity: 87.15,
    surplusBatteryCapacity: 334.4,
    typicalHeatLoadW: 500,
    footprintSqMm: 1080000,
    genericSystemId: "RA-12622",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost: 50000,
    landedCostCurrency: "USD",
  };
}

describe("decorateRecommendation (EBATT-670)", () => {
  it("should return null for a null recommendation", () => {
    expect(decorateRecommendation(null, new Map())).toBeNull();
  });

  it("should keep every engine field and add gate, publisher, brand and version", () => {
    const rec = makeRecommendation(12622);
    const rows = new Map([[12622, makeCandidateRow()]]);

    expect(decorateRecommendation(rec, rows)).toEqual({
      ...rec,
      reviewStatus: "unreviewed",
      dataVintage: "2019-2020",
      priceIndicative: true,
      publisherOrgId: "org_ebatt",
      publisherName: "eBatt.ai",
      brandName: "Eltek",
      systemVersion: 1,
      ratingBasis: null,
    });
  });

  it("should carry the OD-39 rating basis only when all three columns are stated", () => {
    const rec = makeRecommendation(12622);
    const stated = new Map([
      [
        12622,
        makeCandidateRow({
          capacity_rate_hours: 8,
          end_cell_voltage: 1.8,
          capacity_ref_temp_c: 25,
        }),
      ],
    ]);
    expect(decorateRecommendation(rec, stated)!.ratingBasis).toEqual({
      rateHours: 8,
      endCellVoltage: 1.8,
      refTempC: 25,
    });
    const partial = new Map([[12622, makeCandidateRow({ capacity_rate_hours: 8 })]]);
    expect(decorateRecommendation(rec, partial)!.ratingBasis).toBeNull();
    const missing = new Map([[12622, makeCandidateRow()]]);
    expect(decorateRecommendation(rec, missing)!.ratingBasis).toBeNull();
  });

  it("should carry a publisher row's org, its NULL brand and its version", () => {
    const rec = makeRecommendation(12622);
    const rows = new Map([
      [
        12622,
        makeCandidateRow({
          publisher_org_id: "org_kereru",
          publisher_name: "Kereru Power",
          brand_name: null,
          version: 2,
        }),
      ],
    ]);

    const payload = decorateRecommendation(rec, rows);
    expect(payload!.publisherOrgId).toBe("org_kereru");
    expect(payload!.publisherName).toBe("Kereru Power");
    expect(payload!.brandName).toBeNull();
    expect(payload!.systemVersion).toBe(2);
  });

  it("should throw loudly when the recommended id is absent from the prefilter rows", () => {
    expect(() => decorateRecommendation(makeRecommendation(12622), new Map())).toThrow(
      /recommended dc_systems id 12622 missing/,
    );
  });
});
