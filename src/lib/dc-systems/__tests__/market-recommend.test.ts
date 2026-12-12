/**
 * market-recommend unit tests (EBATT-678 Sprint 2, plan cases 1–13). The engine,
 * the row mapper and both decorators run for real over hand-built
 * DcSystemCandidateRow fixtures; the only mock is `server-only`.
 */
import { describe, expect, it, vi } from "vitest";
import type {
  DcCatalogSystemInput,
  DcRecommendOptions,
  DcSystemRequirement,
} from "@/lib/calculations/shared/dc-system-types";
import type { DcPriceKey } from "../types";

vi.mock("server-only", () => ({}));

import type { DcRecommendOptionPayload, DcSystemCandidateRow } from "../types";
import { mapDcSystemRowToCatalogInput } from "../types";
import { recommendDcSystems } from "@/lib/calculations/server/dc-system/engine";
import {
  dcSystemRecommendInputSchema,
} from "../schemas";
import {
  PRICE_AGE_MONTHS,
  footprintOf,
  isPriceAged,
  recommendForMarket,
  type DcMarketRecommendation,
} from "../market-recommend";
import {
  PRICE_AGE_MONTHS as PICK_PRICE_AGE_MONTHS,
  isPriceAged as pickIsPriceAged,
} from "../pick-price";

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
    price_minor: 100000,
    publisher_name: "eBatt.ai",
    brand_name: "Eltek",
    ...overrides,
  };
}

const REQUIREMENT: DcSystemRequirement = {
  nominalBatteryVoltage: 48,
  optimumBatteryCapacityAh: 100,
  optimumChargerContinuousRatingA: 50,
};

const OPTIONS: DcRecommendOptions = { landedCostCurrency: "USD" };

const AGED_CUSTODIAN_ROWS = [
  makeCandidateRow({ id: 1001, total_price: 1000 }),
  makeCandidateRow({ id: 1002, total_price: 2000 }),
  makeCandidateRow({ id: 1003, total_price: 3000 }),
];

const NOW = new Date("2026-11-09T00:00:00.000Z");

const PRICE_KEYS: DcPriceKey[] = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
];

const SYSTEM_PRICE_KEYS = ["totalPrice", "currencyType"] as const;

/** Asserts a pick is the withheld variant: price on request, no price key at either level. */
function expectWithheldPick(pick: DcRecommendOptionPayload | null, id: number): void {
  expect(pick).not.toBeNull();
  const held = pick as DcRecommendOptionPayload;
  expect(held.system.id).toBe(id);
  expect("priceOnRequest" in held).toBe(true);
  expect(held.dataVintage).toBe("2019-2020");
  for (const key of PRICE_KEYS) expect(Object.keys(held)).not.toContain(key);
  for (const key of SYSTEM_PRICE_KEYS) expect(Object.keys(held.system)).not.toContain(key);
}

/** The catalogue input for a fixture row (the row mapper parses the origin). */
function inputOf(row: DcSystemCandidateRow): DcCatalogSystemInput {
  const input = mapDcSystemRowToCatalogInput(row);
  if (input === null) throw new Error(`fixture row ${row.id} has no coordinate`);
  return input;
}

function recommendationOf(
  result: ReturnType<typeof recommendForMarket>,
): DcMarketRecommendation {
  return result.recommendation;
}

describe("isPriceAged (EBATT-678 §4.5, OD-15)", () => {
  it("(1) treats the last day of the second year after a 2019-2020 vintage as fresh", () => {
    expect(isPriceAged("2019-2020", new Date("2022-12-31T23:59:59.999Z"))).toBe(false);
  });

  it("(2) ages a 2019-2020 vintage from 1 Jan of lastYear + 3", () => {
    expect(isPriceAged("2019-2020", new Date("2023-01-01T00:00:00.000Z"))).toBe(true);
  });

  it("(3) applies the same rule to a single-year vintage", () => {
    expect(isPriceAged("2024", new Date("2026-12-31T23:59:59.999Z"))).toBe(false);
    expect(isPriceAged("2024", new Date("2027-01-01T00:00:00.000Z"))).toBe(true);
  });

  it("(4) treats an unparseable vintage as aged", () => {
    expect(isPriceAged("bad", NOW)).toBe(true);
    expect(isPriceAged("", NOW)).toBe(true);
  });
});

describe("pick-price parity (EBATT-709 case 8)", () => {
  // Sprint 6 deleted the server copy: market-recommend re-exports the client-safe rule, so the two
  // bindings are the same function object and a boundary loop would be vacuous.
  it("should export the same 24-month constant as pick-price", () => {
    expect(PICK_PRICE_AGE_MONTHS).toBe(PRICE_AGE_MONTHS);
  });

  it("should re-export pick-price's isPriceAged as the same function object", () => {
    expect(pickIsPriceAged).toBe(isPriceAged);
  });
});

describe("footprintOf (EBATT-709 case 1)", () => {
  const cases: { name: string; row: DcSystemCandidateRow }[] = [
    { name: "the default fixture", row: makeCandidateRow() },
    { name: "a 0x0x0 battery enclosure", row: makeCandidateRow({ battery_enclosure_width_mm: 0, battery_enclosure_depth_mm: 0 }) },
    { name: "a 0x0x0 charger enclosure", row: makeCandidateRow({ charger_enclosure_width_mm: 0, charger_enclosure_depth_mm: 0 }) },
    {
      name: "the 2100x800x800 + 2100x1200x800 enclosure pair",
      row: makeCandidateRow({
        charger_enclosure_height_mm: 2100,
        charger_enclosure_width_mm: 800,
        charger_enclosure_depth_mm: 800,
        battery_enclosure_height_mm: 2100,
        battery_enclosure_width_mm: 1200,
        battery_enclosure_depth_mm: 800,
      }),
    },
  ];

  it.each(cases)("should equal the engine's footprintSqMm for $name", ({ row }) => {
    const input = mapDcSystemRowToCatalogInput(row) as DcCatalogSystemInput;
    const evaluated = recommendDcSystems(REQUIREMENT, [input], OPTIONS).options[0];
    expect(footprintOf(input)).toBe(evaluated.footprintSqMm);
  });
});

describe("recommendForMarket (EBATT-678 §4.5, A3)", () => {
  it("(5) an aged row is price on request in every market (OD-37/DV-5)", () => {
    const result = recommendForMarket(
      REQUIREMENT,
      AGED_CUSTODIAN_ROWS,
      OPTIONS,
      { now: NOW },
    );
    const recommendation = recommendationOf(result);
    expect(recommendation.cheapest).toBeNull();
    // All three rows share the default footprint (920,000 mm²), so the lowest id is smallest.
    expectWithheldPick(recommendation.smallest, 1001);
    expect(recommendation.options.map((o) => o.system.id)).toEqual([1001, 1002, 1003]);
    expect(recommendation.options.every((o) => "priceOnRequest" in o)).toBe(true);
    expect(recommendation.candidateCount).toBe(3);
    expect(result.skippedOriginRows).toBe(0);
  });

  it("(6) picks the fresh row as cheapest and ranks aged ones after it", () => {
    const fresh = makeCandidateRow({
      id: 2001,
      publisher_org_id: "org_kereru",
      publisher_name: "Kereru Power",
      brand_name: null,
      data_vintage: "2026",
      total_price: 5000,
    });
    const recommendation = recommendationOf(
      recommendForMarket(
        REQUIREMENT,
        [fresh, ...AGED_CUSTODIAN_ROWS],
        OPTIONS,
        { now: NOW },
      ),
    );
    expect(recommendation.cheapest?.system.id).toBe(2001);
    expect(recommendation.options.map((o) => o.system.id)).toEqual([2001, 1001, 1002, 1003]);
  });

  it("(7) builds a price-on-request option with no price key at either level", () => {
    const recommendation = recommendationOf(
      recommendForMarket(
        REQUIREMENT,
        [AGED_CUSTODIAN_ROWS[0]],
        OPTIONS,
        { now: NOW },
      ),
    );
    const option = recommendation.options[0];
    expect("priceOnRequest" in option).toBe(true);
    expect(Object.keys(option).sort()).toEqual([
      "brandName",
      "dataVintage",
      "footprintSqMm",
      "genericSystemId",
      "priceOnRequest",
      "publisherName",
      "publisherOrgId",
      "ratingBasis",
      "reviewStatus",
      "surplusBatteryCapacity",
      "surplusChargingCapacity",
      "system",
      "systemVersion",
      "typicalHeatLoadW",
    ]);
    for (const key of PRICE_KEYS) {
      expect(Object.keys(option)).not.toContain(key);
    }
    expect(Object.keys(option.system)).not.toContain("totalPrice");
    expect(Object.keys(option.system)).not.toContain("currencyType");
    if ("priceOnRequest" in option) expect(option.priceOnRequest).toBe(true);
  });

  it("(7b) carries the OD-39 basis on a price-on-request option and never a price key (EBATT-725)", () => {
    const stated = makeCandidateRow({
      id: 3001,
      capacity_rate_hours: 8,
      end_cell_voltage: 1.8,
      capacity_ref_temp_c: 25,
    });
    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, [stated], OPTIONS, { now: NOW }),
    );
    const option = recommendation.options[0];
    expect(option.ratingBasis).toEqual({ rateHours: 8, endCellVoltage: 1.8, refTempC: 25 });
    for (const key of PRICE_KEYS) expect(Object.keys(option)).not.toContain(key);
    expect(Object.keys(option.system)).not.toContain("totalPrice");
    expect(Object.keys(option.system)).not.toContain("currencyType");
  });

  it("(8) when every feasible row is aged returns null headline picks and only price-on-request options", () => {
    const result = recommendForMarket(
      REQUIREMENT,
      AGED_CUSTODIAN_ROWS,
      OPTIONS,
      { now: NOW },
    );
    expect(result.recommendation.cheapest).toBeNull();
    expectWithheldPick(result.recommendation.smallest, 1001);
    expect(result.recommendation.options).toHaveLength(3);
    for (const option of result.recommendation.options) {
      expect("priceOnRequest" in option).toBe(true);
    }
    expect(result.recommendation.candidateCount).toBe(3);
  });

  it("(9) caps options at five across both parts, priced first", () => {
    const priced = [1, 2, 3, 4].map((n) =>
      makeCandidateRow({
        id: 3000 + n,
        publisher_org_id: "org_kereru",
        publisher_name: "Kereru Power",
        data_vintage: "2026",
        total_price: 1000 + n,
      }),
    );
    const aged = [1, 2, 3, 4].map((n) =>
      makeCandidateRow({ id: 4000 + n, total_price: 100 * n }),
    );
    const recommendation = recommendationOf(
      recommendForMarket(
        REQUIREMENT,
        [...priced, ...aged],
        OPTIONS,
        { now: NOW },
      ),
    );
    expect(recommendation.options).toHaveLength(5);
    expect(recommendation.options.slice(0, 4).map((o) => o.system.id)).toEqual([
      3001, 3002, 3003, 3004,
    ]);
    expect(recommendation.options[4].system.id).toBe(4001);
    expect("priceOnRequest" in recommendation.options[4]).toBe(true);
  });

  it("(10) rejects malformed deliveryCountry values and accepts a valid or absent one", () => {
    const body = {
      calculation: {
        nominalBatteryVoltage: 48,
        futureGrowthContingencyPercent: 10,
        designMarginPercent: 10,
        batteryTemperatureDegreesC: 25,
        depthOfDischargePercent: 85,
        rechargeRatePercent: 10,
        loads: [{ isContinuous: true, powerWatts: 1000, durationMinutes: 60 }],
      },
      landedCostCurrency: "USD",
    };
    expect(dcSystemRecommendInputSchema.parse({ ...body, deliveryCountry: "NZ" }).deliveryCountry)
      .toBe("NZ");
    expect(dcSystemRecommendInputSchema.parse(body).deliveryCountry).toBeUndefined();
    for (const bad of ["nz", "NZL", ""]) {
      expect(dcSystemRecommendInputSchema.safeParse({ ...body, deliveryCountry: bad }).success)
        .toBe(false);
    }
  });

  it("(11) an aged non-custodian row is withheld like any other (DV-5)", () => {
    const agedPublisher = makeCandidateRow({
      id: 2002,
      publisher_org_id: "org_kereru",
      publisher_name: "Kereru Power",
      data_vintage: "2020",
      total_price: 5000,
    });
    const recommendation = recommendationOf(
      recommendForMarket(
        REQUIREMENT,
        [agedPublisher, ...AGED_CUSTODIAN_ROWS],
        OPTIONS,
        { now: NOW },
      ),
    );
    expect(recommendation.cheapest).toBeNull();
    expect(recommendation.options.map((o) => o.system.id)).toEqual([1001, 1002, 1003, 2002]);
    expect(recommendation.options.every((o) => "priceOnRequest" in o)).toBe(true);
  });

  it("(12) applies the vintage boundary through `now`", () => {
    const fresh = recommendationOf(
      recommendForMarket(REQUIREMENT, AGED_CUSTODIAN_ROWS, OPTIONS, {
        now: new Date("2022-12-31T23:59:59.999Z"),
      }),
    );
    expect(fresh.cheapest).not.toBeNull();
    expect(fresh.options.every((o) => !("priceOnRequest" in o))).toBe(true);

    const aged = recommendationOf(
      recommendForMarket(REQUIREMENT, AGED_CUSTODIAN_ROWS, OPTIONS, {
        now: new Date("2023-01-01T00:00:00.000Z"),
      }),
    );
    expect(aged.cheapest).toBeNull();
    expectWithheldPick(aged.smallest, 1001);
    expect(aged.options.every((o) => "priceOnRequest" in o)).toBe(true);
  });

  it("(14) DV-1: orders price-on-request options by Ah, then charger A, then id — never by price", () => {
    const rows = [
      makeCandidateRow({ id: 9001, battery_capacity_amp_hours: 900, charger_amps: 60, total_price: 1000 }),
      makeCandidateRow({ id: 7001, battery_capacity_amp_hours: 700, charger_amps: 80, total_price: 2000 }),
      makeCandidateRow({ id: 7002, battery_capacity_amp_hours: 700, charger_amps: 60, total_price: 9000 }),
    ];
    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, rows, OPTIONS, { now: NOW }),
    );
    expect(recommendation.cheapest).toBeNull();
    expectWithheldPick(recommendation.smallest, 7001);
    expect(recommendation.options.map((o) => o.system.id)).toEqual([7002, 7001, 9001]);
    expect(recommendation.candidateCount).toBe(3);
  });

  it("(15) DV-1: priced options precede price-on-request options and keep the engine's cost order", () => {
    const rows = [
      makeCandidateRow({ id: 8001, total_price: 9000 }),
      makeCandidateRow({
        id: 8002,
        publisher_org_id: "org_kereru",
        publisher_name: "Kereru Power",
        data_vintage: "2026",
        total_price: 5000,
      }),
      makeCandidateRow({
        id: 8003,
        publisher_org_id: "org_kereru",
        publisher_name: "Kereru Power",
        data_vintage: "2026",
        total_price: 1000,
      }),
    ];
    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, rows, OPTIONS, { now: NOW }),
    );
    expect(recommendation.options.map((o) => o.system.id)).toEqual([8003, 8002, 8001]);
    expect("priceOnRequest" in recommendation.options[2]).toBe(true);
    expect(recommendation.candidateCount).toBe(3);
  });

  it("(16) DV-1: seven feasible withheld rows and no priced row → five options, candidateCount 7", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      makeCandidateRow({
        id: 6000 + n,
        battery_capacity_amp_hours: n * 100,
        charger_amps: 50,
        total_price: 8000 - n * 1000,
      }),
    );
    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, rows, OPTIONS, { now: NOW }),
    );
    expectWithheldPick(recommendation.smallest, 6001);
    expect(recommendation.options).toHaveLength(5);
    expect(recommendation.options.map((o) => o.system.id)).toEqual([
      6001, 6002, 6003, 6004, 6005,
    ]);
    expect(recommendation.candidateCount).toBe(7);
  });

  it("(17) DV-1: two priced + six withheld → 2 priced + the 3 best-fit withheld, candidateCount 8", () => {
    const priced = [
      makeCandidateRow({
        id: 5001,
        publisher_org_id: "org_kereru",
        publisher_name: "Kereru Power",
        data_vintage: "2026",
        total_price: 100,
      }),
      makeCandidateRow({
        id: 5002,
        publisher_org_id: "org_kereru",
        publisher_name: "Kereru Power",
        data_vintage: "2026",
        total_price: 200,
      }),
    ];
    // Prices fall as fit rises, so the engine's cost order is the reverse of fit order; the option
    // ids therefore prove evaluateInOrder restored the fit order of the three rows it evaluated.
    const withheld = [1, 2, 3, 4, 5, 6].map((n) =>
      makeCandidateRow({
        id: 7000 + n,
        battery_capacity_amp_hours: n * 100,
        charger_amps: 50,
        total_price: 7000 - n * 1000,
      }),
    );
    const recommendation = recommendationOf(
      recommendForMarket(
        REQUIREMENT,
        [...priced, ...withheld],
        OPTIONS,
        { now: NOW },
      ),
    );
    expect(recommendation.options.map((o) => o.system.id)).toEqual([
      5001, 5002, 7001, 7002, 7003,
    ]);
    expect(recommendation.smallest?.system.id).toBe(5001);
    expect("priceOnRequest" in (recommendation.smallest as DcRecommendOptionPayload)).toBe(false);
    expect(recommendation.candidateCount).toBe(8);
  });

  it("(EBATT-709 case 2) only aged rows: smallest is the 1.2 M row, price on request, no price key at either level", () => {
    const smaller = makeCandidateRow({
      id: 2101,
      charger_enclosure_width_mm: 1000,
      charger_enclosure_depth_mm: 600,
      battery_enclosure_width_mm: 1500,
      battery_enclosure_depth_mm: 400,
    });
    const larger = makeCandidateRow({
      id: 2102,
      charger_enclosure_width_mm: 1000,
      charger_enclosure_depth_mm: 800,
      battery_enclosure_width_mm: 2000,
      battery_enclosure_depth_mm: 400,
    });
    expect(footprintOf(inputOf(smaller))).toBe(1_200_000);
    expect(footprintOf(inputOf(larger))).toBe(1_600_000);

    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, [smaller, larger], OPTIONS, { now: NOW }),
    );
    expect(recommendation.cheapest).toBeNull();
    expectWithheldPick(recommendation.smallest, 2101);
    expect(recommendation.smallest?.footprintSqMm).toBe(1_200_000);
    expect(recommendation.candidateCount).toBe(2);
  });

  it("(EBATT-709 case 3) a priced 2.0 M row becomes cheapest while the aged 1.2 M row stays smallest", () => {
    const smaller = makeCandidateRow({
      id: 2101,
      charger_enclosure_width_mm: 1000,
      charger_enclosure_depth_mm: 600,
      battery_enclosure_width_mm: 1500,
      battery_enclosure_depth_mm: 400,
    });
    const larger = makeCandidateRow({
      id: 2102,
      charger_enclosure_width_mm: 1000,
      charger_enclosure_depth_mm: 800,
      battery_enclosure_width_mm: 2000,
      battery_enclosure_depth_mm: 400,
    });
    const fresh = makeCandidateRow({
      id: 2103,
      data_vintage: "2026",
      total_price: 7000,
      charger_enclosure_width_mm: 1000,
      charger_enclosure_depth_mm: 800,
      battery_enclosure_width_mm: 3000,
      battery_enclosure_depth_mm: 400,
    });
    expect(footprintOf(inputOf(fresh))).toBe(2_000_000);

    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, [smaller, larger, fresh], OPTIONS, { now: NOW }),
    );
    expect(recommendation.cheapest?.system.id).toBe(2103);
    expect(recommendation.cheapest?.estimatedLandedCost).toBeGreaterThan(0);
    expectWithheldPick(recommendation.smallest, 2101);
    expect(recommendation.candidateCount).toBe(3);
  });

  it("(EBATT-709 case 4) equal footprints: the lower id wins over the higher id's lower Ah and lower price", () => {
    const lowerId = makeCandidateRow({ id: 2201, battery_capacity_amp_hours: 400, total_price: 9000 });
    const higherId = makeCandidateRow({ id: 2202, battery_capacity_amp_hours: 300, total_price: 100 });
    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, [higherId, lowerId], OPTIONS, { now: NOW }),
    );
    expectWithheldPick(recommendation.smallest, 2201);
    expect(recommendation.cheapest).toBeNull();
  });

  it("(EBATT-709 case 5) a priced row with the least footprint is smallest, decorated like the engine's option", () => {
    const pricedRow = makeCandidateRow({
      id: 2301,
      data_vintage: "2026",
      total_price: 5000,
      charger_enclosure_width_mm: 400,
      charger_enclosure_depth_mm: 400,
      battery_enclosure_width_mm: 500,
      battery_enclosure_depth_mm: 400,
    });
    const aged = makeCandidateRow({ id: 2302, total_price: 100 });
    const evaluated = recommendDcSystems(REQUIREMENT, [inputOf(pricedRow)], OPTIONS).options[0];

    const recommendation = recommendationOf(
      recommendForMarket(REQUIREMENT, [pricedRow, aged], OPTIONS, { now: NOW }),
    );
    expect(recommendation.smallest).toEqual({
      ...evaluated,
      reviewStatus: "unreviewed",
      dataVintage: "2026",
      priceIndicative: true,
      publisherOrgId: "org_ebatt",
      publisherName: "eBatt.ai",
      brandName: "Eltek",
      systemVersion: 1,
      ratingBasis: null,
    });
    expect("priceOnRequest" in (recommendation.smallest as DcRecommendOptionPayload)).toBe(false);
  });

  it("(13) counts a row with a malformed origin as skipped and does not throw", () => {
    const result = recommendForMarket(
      REQUIREMENT,
      [makeCandidateRow({ id: 5001, origin_lat_lng: "not-a-coordinate" })],
      OPTIONS,
      { now: NOW },
    );
    expect(result.skippedOriginRows).toBe(1);
    expect(result.recommendation.options).toEqual([]);
    expect(result.recommendation.smallest).toBeNull();
    expect(result.recommendation.candidateCount).toBe(0);
  });
});
