/**
 * runDcSystemRecommendation unit tests (EBATT-677 Sprint 1, plan Phase 1.2 /
 * spec cases 1–3). The D1 boundary is a plain stub whose `.all()` returns the
 * prefilter rows; the engine, mapper and decorator run for real.
 */
import { describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcSystemCandidateRow } from "../types";
import type { DcSystemRecommendInput } from "../schemas";

vi.mock("server-only", () => ({}));

import { DcSystemEngineError } from "@/lib/calculations/server/dc-system/engine";
import { runDcSystemRecommendation } from "../recommend-service";

function stubDb(rows: DcSystemCandidateRow[]): D1Database {
  return {
    prepare: () => ({
      bind: () => ({
        all: async () => ({ results: rows, success: true }),
      }),
    }),
  } as unknown as D1Database;
}

/** Records prepared SQL; `.all()` returns the prefilter rows. EBATT-703 Sprint 5
 *  removed the market publisher count, so a run issues only the prefilter. */
function stubDbRecording(rows: DcSystemCandidateRow[]): {
  db: D1Database;
  prepared: string[];
} {
  const prepared: string[] = [];
  const db = {
    prepare(sql: string) {
      prepared.push(sql);
      const statement = {
        bind: () => statement,
        all: async () => ({ results: rows, success: true }),
      };
      return statement;
    },
  } as unknown as D1Database;
  return { db, prepared };
}

function makeCandidateRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 1001,
    battery_voltage: 48,
    charger_amps: 200,
    battery_capacity_amp_hours: 400,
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
    total_price: 1000,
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
    price_minor: 100000,
    row_version: 1,
    publisher_name: "eBatt.ai",
    brand_name: "Eltek",
    ...overrides,
  };
}

const INPUT: DcSystemRecommendInput = {
  calculation: {
    nominalBatteryVoltage: 48,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 1000, durationMinutes: 60 },
      { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
    ],
  },
  landedCostCurrency: "USD",
};

/** Case 1 characterises the payload shape, so it pins a current vintage and the clock: under
 *  OD-37 an aged row would be withheld and the snapshot would show no picks. */
const ROWS: DcSystemCandidateRow[] = [
  makeCandidateRow({ id: 1001, total_price: 1000, data_vintage: "2026" }),
  makeCandidateRow({
    id: 1002,
    total_price: 2000,
    data_vintage: "2026",
    charger_enclosure_width_mm: 500,
    charger_enclosure_depth_mm: 500,
    battery_enclosure_width_mm: 600,
    battery_enclosure_depth_mm: 500,
  }),
  makeCandidateRow({
    id: 1003,
    total_price: 500,
    data_vintage: "2026",
    origin_lat_lng: "not-a-coordinate",
  }),
];

describe("runDcSystemRecommendation (EBATT-677 Sprint 1)", () => {
  it("(1) builds the pre-extraction payload and returns the three prefilter rows", async () => {
    const run = await runDcSystemRecommendation(
      stubDb(ROWS),
      INPUT,
      new Date("2026-11-09T00:00:00Z"),
    );

    expect(run.rows).toHaveLength(3);
    expect(run.payload.skippedOriginRows).toBe(1);
    expect(Object.keys(run.payload)).toEqual([
      "requirement",
      "recommendation",
      "skippedOriginRows",
    ]);
    expect(Object.keys(run.payload.recommendation)).toEqual([
      "cheapest",
      "smallest",
      "options",
      "candidateCount",
      "deliveryEstimated",
      "deliveryCountry",
    ]);
    expect(run.payload).toMatchInlineSnapshot(`
      {
        "recommendation": {
          "candidateCount": 2,
          "cheapest": {
            "brandName": "Eltek",
            "dataVintage": "2026",
            "deliveryCostFactor": 1,
            "estimatedLandedCost": 1000,
            "footprintSqMm": 920000,
            "genericSystemId": "48V.200A.400Ah",
            "landedCostCurrency": "USD",
            "landedCostCurrencyConversion": 1,
            "priceIndicative": true,
            "publisherName": "eBatt.ai",
            "publisherOrgId": "org_ebatt",
            "ratingBasis": null,
            "reviewStatus": "unreviewed",
            "surplusBatteryCapacity": 0.8705575980392157,
            "surplusChargingCapacity": 0.8699448529411764,
            "system": {
              "batteryCapacityAmpHours": 400,
              "batteryEnclosureDepthMm": 700,
              "batteryEnclosureDescription": "Two-tier battery cabinet",
              "batteryEnclosureHeightMm": 1400,
              "batteryEnclosureWidthMm": 800,
              "batteryVoltage": 48,
              "chargerAmps": 200,
              "chargerEnclosureDepthMm": 600,
              "chargerEnclosureDescription": "Freestanding charger cubicle",
              "chargerEnclosureHeightMm": 1800,
              "chargerEnclosureWidthMm": 600,
              "chargerInputMcbPolesCount": 3,
              "chargerInputMcbPolesRating": 63,
              "chargerInputSupply": 415,
              "countryOfOrigin": "Singapore",
              "currencyType": "USD",
              "id": 1001,
              "originLatitudeDeg": 1.3521,
              "originLongitudeDeg": 103.8198,
              "totalPrice": 1000,
              "vendorDescription": "Eltek",
            },
            "systemVersion": 1,
            "typicalHeatLoadW": 1200,
          },
          "deliveryCountry": null,
          "deliveryEstimated": false,
          "options": [
            {
              "brandName": "Eltek",
              "dataVintage": "2026",
              "deliveryCostFactor": 1,
              "estimatedLandedCost": 1000,
              "footprintSqMm": 920000,
              "genericSystemId": "48V.200A.400Ah",
              "landedCostCurrency": "USD",
              "landedCostCurrencyConversion": 1,
              "priceIndicative": true,
              "publisherName": "eBatt.ai",
              "publisherOrgId": "org_ebatt",
              "ratingBasis": null,
              "reviewStatus": "unreviewed",
              "surplusBatteryCapacity": 0.8705575980392157,
              "surplusChargingCapacity": 0.8699448529411764,
              "system": {
                "batteryCapacityAmpHours": 400,
                "batteryEnclosureDepthMm": 700,
                "batteryEnclosureDescription": "Two-tier battery cabinet",
                "batteryEnclosureHeightMm": 1400,
                "batteryEnclosureWidthMm": 800,
                "batteryVoltage": 48,
                "chargerAmps": 200,
                "chargerEnclosureDepthMm": 600,
                "chargerEnclosureDescription": "Freestanding charger cubicle",
                "chargerEnclosureHeightMm": 1800,
                "chargerEnclosureWidthMm": 600,
                "chargerInputMcbPolesCount": 3,
                "chargerInputMcbPolesRating": 63,
                "chargerInputSupply": 415,
                "countryOfOrigin": "Singapore",
                "currencyType": "USD",
                "id": 1001,
                "originLatitudeDeg": 1.3521,
                "originLongitudeDeg": 103.8198,
                "totalPrice": 1000,
                "vendorDescription": "Eltek",
              },
              "systemVersion": 1,
              "typicalHeatLoadW": 1200,
            },
            {
              "brandName": "Eltek",
              "dataVintage": "2026",
              "deliveryCostFactor": 1,
              "estimatedLandedCost": 2000,
              "footprintSqMm": 550000,
              "genericSystemId": "48V.200A.400Ah",
              "landedCostCurrency": "USD",
              "landedCostCurrencyConversion": 1,
              "priceIndicative": true,
              "publisherName": "eBatt.ai",
              "publisherOrgId": "org_ebatt",
              "ratingBasis": null,
              "reviewStatus": "unreviewed",
              "surplusBatteryCapacity": 0.8705575980392157,
              "surplusChargingCapacity": 0.8699448529411764,
              "system": {
                "batteryCapacityAmpHours": 400,
                "batteryEnclosureDepthMm": 500,
                "batteryEnclosureDescription": "Two-tier battery cabinet",
                "batteryEnclosureHeightMm": 1400,
                "batteryEnclosureWidthMm": 600,
                "batteryVoltage": 48,
                "chargerAmps": 200,
                "chargerEnclosureDepthMm": 500,
                "chargerEnclosureDescription": "Freestanding charger cubicle",
                "chargerEnclosureHeightMm": 1800,
                "chargerEnclosureWidthMm": 500,
                "chargerInputMcbPolesCount": 3,
                "chargerInputMcbPolesRating": 63,
                "chargerInputSupply": 415,
                "countryOfOrigin": "Singapore",
                "currencyType": "USD",
                "id": 1002,
                "originLatitudeDeg": 1.3521,
                "originLongitudeDeg": 103.8198,
                "totalPrice": 2000,
                "vendorDescription": "Eltek",
              },
              "systemVersion": 1,
              "typicalHeatLoadW": 1200,
            },
          ],
          "smallest": {
            "brandName": "Eltek",
            "dataVintage": "2026",
            "deliveryCostFactor": 1,
            "estimatedLandedCost": 2000,
            "footprintSqMm": 550000,
            "genericSystemId": "48V.200A.400Ah",
            "landedCostCurrency": "USD",
            "landedCostCurrencyConversion": 1,
            "priceIndicative": true,
            "publisherName": "eBatt.ai",
            "publisherOrgId": "org_ebatt",
            "ratingBasis": null,
            "reviewStatus": "unreviewed",
            "surplusBatteryCapacity": 0.8705575980392157,
            "surplusChargingCapacity": 0.8699448529411764,
            "system": {
              "batteryCapacityAmpHours": 400,
              "batteryEnclosureDepthMm": 500,
              "batteryEnclosureDescription": "Two-tier battery cabinet",
              "batteryEnclosureHeightMm": 1400,
              "batteryEnclosureWidthMm": 600,
              "batteryVoltage": 48,
              "chargerAmps": 200,
              "chargerEnclosureDepthMm": 500,
              "chargerEnclosureDescription": "Freestanding charger cubicle",
              "chargerEnclosureHeightMm": 1800,
              "chargerEnclosureWidthMm": 500,
              "chargerInputMcbPolesCount": 3,
              "chargerInputMcbPolesRating": 63,
              "chargerInputSupply": 415,
              "countryOfOrigin": "Singapore",
              "currencyType": "USD",
              "id": 1002,
              "originLatitudeDeg": 1.3521,
              "originLongitudeDeg": 103.8198,
              "totalPrice": 2000,
              "vendorDescription": "Eltek",
            },
            "systemVersion": 1,
            "typicalHeatLoadW": 1200,
          },
        },
        "requirement": {
          "batteryAgingFactor": 1.25,
          "batteryTemperatureCorrectionFactor": 1,
          "capacityBasisNote": "Design aid only — not the procurement figure. Procure against the IEEE 485 sizing result.",
          "capacityRatingFactor": 1.3,
          "continuousLoadCurrentA": 20.833333333333332,
          "designEnergyDemandWh": 1300,
          "optimumBatteryCapacityAh": 51.77696078431373,
          "optimumChargerContinuousRatingA": 26.011029411764707,
          "totalEnergyDemandWh": 1083.3333333333333,
          "totalLoadWatts": 1500,
          "warnings": [],
        },
        "skippedOriginRows": 1,
      }
    `);
  });

  it("(2) returns null picks, zero candidates and no rows when the prefilter is empty", async () => {
    const run = await runDcSystemRecommendation(stubDb([]), INPUT);
    expect(run.rows).toEqual([]);
    expect(run.payload.recommendation.cheapest).toBeNull();
    expect(run.payload.recommendation.smallest).toBeNull();
    expect(run.payload.recommendation.options).toEqual([]);
    expect(run.payload.recommendation.candidateCount).toBe(0);
    expect(run.payload.recommendation.deliveryEstimated).toBe(false);
    expect(run.payload.recommendation.deliveryCountry).toBeNull();
    expect(run.payload.skippedOriginRows).toBe(0);
  });

  it("(4) issues exactly one D1 statement for a request with a deliveryCountry", async () => {
    const rows = [
      makeCandidateRow({ id: 1001, total_price: 1000 }),
      makeCandidateRow({ id: 1002, total_price: 2000 }),
    ];
    const { db, prepared } = stubDbRecording(rows);
    const run = await runDcSystemRecommendation(
      db,
      { ...INPUT, deliveryCountry: "NZ" },
      new Date("2026-11-09T00:00:00Z"),
    );
    // One statement: the prefilter. The market publisher count is gone (OD-37).
    expect(prepared).toHaveLength(1);
    expect(run.payload.recommendation.cheapest).toBeNull();
    expect(run.payload.recommendation.deliveryCountry).toBe("NZ");
    expect(run.payload.recommendation.options).toHaveLength(2);
    for (const option of run.payload.recommendation.options) {
      expect("priceOnRequest" in option).toBe(true);
    }
  });

  it("(5) withholds an aged price in every market and for every publisher (OD-37)", async () => {
    const rows = [
      makeCandidateRow({ id: 1001, total_price: 1000 }),
      makeCandidateRow({ id: 1002, total_price: 2000 }),
    ];
    const { db } = stubDbRecording(rows);
    const run = await runDcSystemRecommendation(
      db,
      { ...INPUT, deliveryCountry: "NZ" },
      new Date("2026-11-09T00:00:00Z"),
    );
    expect(run.payload.recommendation.cheapest).toBeNull();
    expect(run.payload.recommendation.deliveryCountry).toBe("NZ");
    expect(run.payload.recommendation.options).toHaveLength(2);
    for (const option of run.payload.recommendation.options) {
      expect("priceOnRequest" in option).toBe(true);
    }
  });

  it("(3) lets DcSystemEngineError propagate instead of swallowing it", async () => {
    const noContinuousLoad = {
      ...INPUT,
      calculation: {
        ...INPUT.calculation,
        loads: [{ isContinuous: false, powerWatts: 1000, durationMinutes: 60 }],
      },
    } as unknown as DcSystemRecommendInput;

    await expect(runDcSystemRecommendation(stubDb([]), noContinuousLoad)).rejects.toBeInstanceOf(
      DcSystemEngineError,
    );
  });
});
