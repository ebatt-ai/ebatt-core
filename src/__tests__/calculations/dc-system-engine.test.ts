/**
 * Hand-derived recommendation-core fixtures for the DC power system sizing
 * engine (EBATT-303 Sprint 5 — spec §5-Sprint-5), one it() per spec case:
 * (1) filter semantics with boundary-equal rows, (2) surplus capacities at
 * 4 s.f., (3) heat load / genericSystemId / footprint, (4) haversine →
 * delivery bands, (5) exact band boundaries, (6) explicit no-delivery
 * state, (7) AUD→USD conversion + unsupported currency, (8) cheapest vs
 * smallest divergence, (9) smallest tie-breaks, (10) empty candidate set,
 * (11) numeric-core error paths (direct computeDcSystemDemand calls,
 * deliberately bypassing Zod — plan D7), (12) perf smoke: 2,183 synthetic
 * candidates (full-catalog scale) through recommendDcSystems in <250 ms.
 * These paths have zero golden coverage — the historical CSV carries no
 * recommendation columns; every expected value is hand-derived (spec §5).
 */
import { beforeAll, describe, expect, expectTypeOf, it, vi } from "vitest";
import type {
  DcCatalogSystemInput,
  DcRecommendOptions,
  DcSystemCalculationInput,
  DcSystemRequirement,
} from "@/lib/calculations/shared/dc-system-types";
import { DC_MAX_RECOMMEND_OPTIONS } from "@/lib/calculations/shared/dc-system-types";
import type {
  DcPriceKey,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
// Client-safe (no `server-only`), so a plain static import is correct here — unlike the
// engine and tables modules below, which must be resolved dynamically after the mock.
import { dcSystemCalculateInputSchema } from "@/lib/calculations/shared/dc-system-schemas";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/dc-system/engine");
type Tables = typeof import("@/lib/calculations/server/dc-system/tables");
type EngineError = InstanceType<Engine["DcSystemEngineError"]>;

// Wall-clock bounds measure the runner, not the product: meaningful on a known
// machine, meaningless on a shared CI runner (EBATT-391 §1.3a). They must not
// gate merges — the same call EBATT-390 made for the GPU-dependent E2E rows.
// Runs by default; CI sets PERF_ASSERTIONS=off.
const perfIt = process.env.PERF_ASSERTIONS === "off" ? it.skip : it;

/** Spec §5-Sprint-5 case 12 wall-time budget, ms (rack-config-perf idiom). */
const PERF_BUDGET_MS = 250;
/** Full-catalog scale (spec finding: systems.csv USD 2,123 + AUD 60 rows). */
const CANDIDATE_COUNT = 2_183;

/** Spec case 2's exact requirement values (plan D4), shared across cases. */
const REQUIREMENT: DcSystemRequirement = {
  nominalBatteryVoltage: 108,
  optimumBatteryCapacityAh: 701.41,
  optimumChargerContinuousRatingA: 116.437,
};

const SINGAPORE = { lat: 1.342051, lng: 103.942513 }; // Eltek origin (spec §5 case 4)
const SYDNEY = { lat: -33.92101, lng: 151.184037 }; // Eaton origin (spec §5 case 4)
const JAKARTA = { lat: -6.2088, lng: 106.8456 };

/** No-delivery ranking options shared by cases 2–3 and 6–10. */
const USD_NO_DELIVERY: DcRecommendOptions = { landedCostCurrency: "USD" };

/** Deterministic catalog-row factory (plan D3). Defaults are feasible vs
 *  REQUIREMENT; footprint 600×400 + 800×500 = 640,000 sq mm. */
function makeCandidate(
  id: number,
  overrides: Partial<DcCatalogSystemInput> = {},
): DcCatalogSystemInput {
  return {
    id,
    batteryVoltage: 108,
    chargerAmps: 150,
    batteryCapacityAmpHours: 1000,
    chargerEnclosureHeightMm: 2000,
    chargerEnclosureWidthMm: 600,
    chargerEnclosureDepthMm: 400,
    chargerEnclosureDescription: "Freestanding charger cubicle",
    batteryEnclosureHeightMm: 1800,
    batteryEnclosureWidthMm: 800,
    batteryEnclosureDepthMm: 500,
    batteryEnclosureDescription: "Two-tier battery stand",
    chargerInputSupply: 415,
    chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 32,
    vendorDescription: "Eltek 108V DC system",
    countryOfOrigin: "Singapore",
    originLatitudeDeg: SINGAPORE.lat,
    originLongitudeDeg: SINGAPORE.lng,
    totalPrice: 10_000,
    currencyType: "USD",
    ...overrides,
  };
}

/** Golden-row-1-shaped numeric-core input (plan D7); case 11 mutates it. */
function makeCalcInput(
  overrides: Partial<DcSystemCalculationInput> = {},
): DcSystemCalculationInput {
  return {
    nominalBatteryVoltage: 108,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: -5,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
      { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
    ],
    ...overrides,
  };
}

/** Index-derived perf fixture (plan D6): every row filter-feasible
 *  (amps 120–159 ≥ 116.437, Ah 750–1249 ≥ 701.41), USD/AUD alternating,
 *  origins spread across valid lat/lng ranges — no Math.random, no Date.now. */
function syntheticCandidate(i: number): DcCatalogSystemInput {
  return makeCandidate(i + 1, {
    chargerAmps: 120 + (i % 40),
    batteryCapacityAmpHours: 750 + (i % 500),
    currencyType: i % 2 === 0 ? "USD" : "AUD",
    originLatitudeDeg: -30 + (i % 60),
    originLongitudeDeg: 60 + (i % 90),
    totalPrice: 5_000 + (i % 1_000) * 7,
  });
}

const PERF_CANDIDATES: DcCatalogSystemInput[] = Array.from(
  { length: CANDIDATE_COUNT },
  (_, i) => syntheticCandidate(i),
);

describe("DC system recommendation core (EBATT-303 Sprint 5)", () => {
  let engine: Engine;
  let tables: Tables;

  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/dc-system/engine");
    tables = await import("@/lib/calculations/server/dc-system/tables");
  });

  /** Asserts fn throws a DcSystemEngineError carrying exactly `code`. */
  function expectEngineThrow(fn: () => unknown, code: EngineError["code"]): void {
    let caught: unknown = null;
    try {
      fn();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(engine.DcSystemEngineError);
    expect((caught as EngineError).code).toBe(code);
  }

  // Case 1 (engine L108–113: voltage ===, chargerAmps >=, batteryAh >=)
  it("should filter on exact voltage and >= bounds, keeping boundary-equal rows", () => {
    const catalog = [
      makeCandidate(1, { batteryVoltage: 107 }), // wrong voltage — out
      makeCandidate(2, { chargerAmps: 116.437 }), // boundary-equal amps — in
      makeCandidate(3, { batteryCapacityAmpHours: 701.41 }), // boundary-equal Ah — in
      makeCandidate(4, { chargerAmps: 116 }), // below amps bound — out
      makeCandidate(5, { batteryCapacityAmpHours: 701 }), // below Ah bound — out
    ];
    const kept = engine.filterCandidateSystems(REQUIREMENT, catalog);
    expect(kept.map((s) => s.id)).toEqual([2, 3]);
  });

  // Case 2: 1 − 116.437/150 = 0.223753…; 1 − 701.41/1000 = 0.29859
  it("should compute surplus charging 0.2238 and surplus battery 0.2986 at 4 significant figures", () => {
    const { cheapest } = engine.recommendDcSystems(REQUIREMENT, [makeCandidate(1)], USD_NO_DELIVERY);
    expect(cheapest?.surplusChargingCapacity.toPrecision(4)).toBe("0.2238");
    expect(cheapest?.surplusBatteryCapacity.toPrecision(4)).toBe("0.2986");
  });

  // Case 3: 150 × (108 × 1.25) × 0.1 = 2025 (exact in IEEE-754, verified);
  // genericSystemId + footprint pinned on the same evaluated row (plan phase 2)
  it("should compute heat load 2025 W, generic system id, and footprint 640,000 sq mm", () => {
    const { cheapest } = engine.recommendDcSystems(REQUIREMENT, [makeCandidate(1)], USD_NO_DELIVERY);
    expect(cheapest?.typicalHeatLoadW).toBe(2025);
    expect(cheapest?.genericSystemId).toBe("108V.150A.1000Ah");
    expect(cheapest?.footprintSqMm).toBe(640_000);
  });

  // Case 4 (spec literals carry attempt-04's independent Python recomputation)
  it("should compute haversine distances and map them to delivery cost bands", () => {
    const sgSydney = engine.haversineDistanceKm(SINGAPORE.lat, SINGAPORE.lng, SYDNEY.lat, SYDNEY.lng);
    expect(Math.abs(sgSydney - 6296.24)).toBeLessThan(0.01);
    expect(tables.deliveryCostFactorFor(sgSydney)).toBe(1.3);
    const sgJakarta = engine.haversineDistanceKm(SINGAPORE.lat, SINGAPORE.lng, JAKARTA.lat, JAKARTA.lng);
    expect(Math.abs(sgJakarta - 899.35)).toBeLessThan(0.01);
    expect(tables.deliveryCostFactorFor(sgJakarta)).toBe(1.2);
    const zeroKm = engine.haversineDistanceKm(SINGAPORE.lat, SINGAPORE.lng, SINGAPORE.lat, SINGAPORE.lng);
    expect(zeroKm).toBe(0);
    expect(tables.deliveryCostFactorFor(zeroKm)).toBe(1.05);
  });

  // Case 5 (≥-lookup, smallest qualifying band — tables L112–121)
  it("should resolve exact band boundaries: 250 km → 1.05, 250.01 km → 1.10", () => {
    expect(tables.deliveryCostFactorFor(250)).toBe(1.05);
    expect(tables.deliveryCostFactorFor(250.01)).toBe(1.1);
  });

  // Case 6 (explicit no-estimate state — §4.1 DcRecommendOptions)
  it("should apply delivery factor 1.0 and report deliveryEstimated false without a delivery point", () => {
    const result = engine.recommendDcSystems(REQUIREMENT, [makeCandidate(1)], USD_NO_DELIVERY);
    expect(result.deliveryEstimated).toBe(false);
    expect(result.cheapest?.deliveryCostFactor).toBe(1.0);
  });

  // Case 7: conversion 0.65/1.0 = 0.65; the NZD row is filter-FEASIBLE so the
  // throw comes from the conversion inside recommendDcSystems, not vacuously
  // from an already-filtered row (plan D2)
  it("should convert AUD prices at 0.65, rank the equal-price AUD row cheaper, and throw on NZD", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(1), makeCandidate(2, { currencyType: "AUD" })],
      USD_NO_DELIVERY,
    );
    expect(result.cheapest?.system.id).toBe(2); // 10,000 AUD → 6,500 USD < 10,000 USD
    expect(result.cheapest?.landedCostCurrencyConversion).toBe(0.65);
    expect(result.cheapest?.estimatedLandedCost).toBe(6_500);
    const nzdCatalog = [makeCandidate(3, { currencyType: "NZD" })];
    expectEngineThrow(
      () => engine.recommendDcSystems(REQUIREMENT, nzdCatalog, USD_NO_DELIVERY),
      "unsupported_currency",
    );
  });

  // Case 8: id 1 cheap/large (800,000 sq mm), id 2 expensive/small (320,000),
  // id 3 middle on both (10,000 / 640,000)
  it("should select different systems for cheapest and smallest when they diverge", () => {
    const catalog = [
      makeCandidate(1, { totalPrice: 5_000, chargerEnclosureWidthMm: 1_000 }),
      makeCandidate(2, { totalPrice: 20_000, chargerEnclosureWidthMm: 300, batteryEnclosureWidthMm: 400 }),
      makeCandidate(3),
    ];
    const result = engine.recommendDcSystems(REQUIREMENT, catalog, USD_NO_DELIVERY);
    expect(result.cheapest?.system.id).toBe(1);
    expect(result.smallest?.system.id).toBe(2);
    expect(result.candidateCount).toBe(3);
  });

  // Case 9 (smallest tie-breaks: footprint → landed cost → id, engine L169–174;
  // the id-tie pair is passed in [4, 3] order so input order cannot mask it)
  it("should break smallest ties by landed cost, then by id", () => {
    const costTie = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(1, { totalPrice: 8_000 }), makeCandidate(2, { totalPrice: 7_000 })],
      USD_NO_DELIVERY,
    );
    expect(costTie.smallest?.system.id).toBe(2); // equal footprint — lower cost wins
    const idTie = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(4), makeCandidate(3)],
      USD_NO_DELIVERY,
    );
    expect(idTie.smallest?.system.id).toBe(3); // equal footprint AND cost — lower id wins
  });

  // Case 10 (empty-set state — nulls, never a throw)
  it("should return nulls and candidateCount 0 when no candidate survives the filter", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(1, { batteryVoltage: 110 }), makeCandidate(2, { batteryVoltage: 24 })],
      USD_NO_DELIVERY,
    );
    expect(result).toEqual({
      cheapest: null,
      smallest: null,
      options: [],
      candidateCount: 0,
      deliveryEstimated: false,
    });
  });

  // EBATT-678 Sprint 1 cases 1–4, 6, 8 (engine `options`; case 5 is the empty-set literal above)
  it("should return all feasible systems as options, cheapest first, when fewer than 5", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [
        makeCandidate(1, { totalPrice: 9_000 }),
        makeCandidate(2, { totalPrice: 7_000 }),
        makeCandidate(3, { totalPrice: 8_000 }),
      ],
      USD_NO_DELIVERY,
    );
    expect(result.options.map((o) => o.system.id)).toEqual([2, 3, 1]);
  });

  it("should cap options at DC_MAX_RECOMMEND_OPTIONS when 7 systems are feasible", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [
        makeCandidate(1, { totalPrice: 9_000 }),
        makeCandidate(2, { totalPrice: 5_000 }),
        makeCandidate(3, { totalPrice: 7_000 }),
        makeCandidate(4, { totalPrice: 3_000 }),
        makeCandidate(5, { totalPrice: 8_000 }),
        makeCandidate(6, { totalPrice: 2_000 }),
        makeCandidate(7, { totalPrice: 6_000 }),
      ],
      USD_NO_DELIVERY,
    );
    expect(result.options).toHaveLength(DC_MAX_RECOMMEND_OPTIONS);
    expect(result.options).toHaveLength(5); // pin the cap value itself
    expect(result.options.map((o) => o.system.id)).toEqual([6, 4, 2, 7, 3]);
  });

  it("should break equal landed-cost options by ascending id", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(4), makeCandidate(3), makeCandidate(5)],
      USD_NO_DELIVERY,
    );
    expect(result.options.map((o) => o.system.id)).toEqual([3, 4, 5]);
  });

  it("should set options[0] to the same system as cheapest", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(1, { totalPrice: 9_000 }), makeCandidate(2, { totalPrice: 7_000 })],
      USD_NO_DELIVERY,
    );
    expect(result.options[0]?.system.id).toBe(result.cheapest?.system.id);
  });

  it("should exclude infeasible systems from options", () => {
    const result = engine.recommendDcSystems(
      REQUIREMENT,
      [makeCandidate(1), makeCandidate(2, { batteryVoltage: 24 })],
      USD_NO_DELIVERY,
    );
    expect(result.options.map((o) => o.system.id)).toEqual([1]);
  });

  it("should keep DcPriceKey in step with the payload's price-bearing keys", () => {
    const PRICE_KEYS = [
      "estimatedLandedCost",
      "landedCostCurrency",
      "landedCostCurrencyConversion",
      "deliveryCostFactor",
      "priceIndicative",
    ] as const satisfies readonly DcPriceKey[];
    // Compile-time set equality: a renamed/added key on either side fails tsc.
    expectTypeOf<DcPriceKey>().toEqualTypeOf<(typeof PRICE_KEYS)[number]>();
    expectTypeOf<(typeof PRICE_KEYS)[number]>().toMatchTypeOf<keyof DcRecommendedSystemPayload>();
    expect(PRICE_KEYS).toHaveLength(5);
  });

  // Case 11 (plan D7: direct engine calls — Zod blocks these at the route
  // boundary; this pins the engine's own defense-in-depth throws)
  it("should throw typed engine errors for the three numeric-core failure paths", () => {
    const noContinuous = makeCalcInput({
      loads: [{ isContinuous: false, powerWatts: 5000, durationMinutes: 300 }],
    });
    const overlongDuration = makeCalcInput({
      loads: [{ isContinuous: true, powerWatts: 5000, durationMinutes: 100_000 }],
    });
    expectEngineThrow(() => engine.computeDcSystemDemand(noContinuous), "no_continuous_load");
    expectEngineThrow(
      () => engine.computeDcSystemDemand(makeCalcInput({ batteryTemperatureDegreesC: 22 })),
      "temperature_not_tabulated",
    );
    expectEngineThrow(() => engine.computeDcSystemDemand(overlongDuration), "duration_out_of_range");
  });

  // Case 12 (timing brackets the engine call only — fixtures are module-level)
  perfIt("should recommend across 2,183 synthetic candidates in under 250 ms", () => {
    const start = performance.now();
    const result = engine.recommendDcSystems(REQUIREMENT, PERF_CANDIDATES, {
      landedCostCurrency: "USD",
      delivery: { latitudeDeg: SYDNEY.lat, longitudeDeg: SYDNEY.lng },
    });
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(PERF_BUDGET_MS);
    // The work actually happened: every synthetic row was feasible.
    expect(result.candidateCount).toBe(CANDIDATE_COUNT);
    expect(result.deliveryEstimated).toBe(true);
    expect(result.cheapest).not.toBeNull();
  });

  // Case 12 without the timing (EBATT-BUGFIX-655): perfIt skips the whole case under
  // PERF_ASSERTIONS=off, correctness assertions included, so this runs always.
  it("should keep all 2,183 synthetic candidates feasible and estimate Sydney delivery", () => {
    const result = engine.recommendDcSystems(REQUIREMENT, PERF_CANDIDATES, {
      landedCostCurrency: "USD",
      delivery: { latitudeDeg: SYDNEY.lat, longitudeDeg: SYDNEY.lng },
    });
    expect(result.candidateCount).toBe(CANDIDATE_COUNT);
    expect(result.deliveryEstimated).toBe(true);
    expect(result.cheapest).not.toBeNull();
  });

  /**
   * EBATT-465 Sprint 4 (spec §5, cases 15-18) — the load-selection question, closed on
   * evidence. Spec finding F2 (§2.5) says engine.ts:39's first-continuous selection cannot
   * differ from a longest-continuous rule, because the schema admits exactly one continuous
   * load. These cases pin that mechanism instead of restating it: case 16 is the refine,
   * case 17 is the behaviour it makes inevitable. Cases 15 and 18 pin the two domain edges.
   */
  describe("EBATT-465 Sprint 4 — the load-selection question, closed on evidence", () => {
    // Case 16 — the mechanism. dc-system-schemas.ts:43-46 is what makes "first" and
    // "longest" the same load; before this it had zero test coverage anywhere in src/.
    it("should reject two continuous loads with the exact message, and accept one", () => {
      const twoContinuous = dcSystemCalculateInputSchema.safeParse(
        makeCalcInput({
          loads: [
            { isContinuous: true, powerWatts: 5000, durationMinutes: 90 },
            { isContinuous: true, powerWatts: 3000, durationMinutes: 600 },
          ],
        }),
      );
      expect(twoContinuous.success).toBe(false);
      // Narrowed rather than optional-chained: safeParse's return is a discriminated union,
      // and `?.` on it would silently type as `undefined` on the success branch.
      const messages = twoContinuous.success
        ? []
        : twoContinuous.error.issues.map((i) => i.message);
      expect(messages).toContain("Exactly one continuous load is required");
      // Non-vacuity: the one-continuous counterpart must parse, or the case above could
      // be passing on an unrelated malformation of the body.
      const oneContinuous = dcSystemCalculateInputSchema.safeParse(
        makeCalcInput({
          loads: [
            { isContinuous: true, powerWatts: 5000, durationMinutes: 90 },
            { isContinuous: false, powerWatts: 3000, durationMinutes: 600 },
          ],
        }),
      );
      expect(oneContinuous.success).toBe(true);
    });

    // Case 17 — the behaviour. A 90-minute CONTINUOUS load with two much longer
    // NON-continuous loads: the factor and the current must both track the continuous one.
    it("should size on the continuous load even when non-continuous loads are longer", () => {
      const r = engine.computeDcSystemDemand(
        makeCalcInput({
          loads: [
            { isContinuous: true, powerWatts: 5000, durationMinutes: 90 },
            { isContinuous: false, powerWatts: 8000, durationMinutes: 600 },
            { isContinuous: false, powerWatts: 2000, durationMinutes: 1200 },
          ],
        }),
      );
      expect(r.capacityRatingFactor).toBe(tables.capacityRatingFactorFor(90));
      expect(r.capacityRatingFactor).toBe(1.275);
      // The discriminating assertion: without it a longest-load engine passes too.
      expect(r.capacityRatingFactor).not.toBe(tables.capacityRatingFactorFor(1200));
      expect(r.continuousLoadCurrentA).toBe(5000 / 108);
      // The non-continuous loads are NOT ignored — they still contribute their energy
      // (engine.ts:49-52). Only the FACTOR and the CURRENT are continuous-only:
      // 5000×(90/60) + 8000×(600/60) + 2000×(1200/60) = 7500 + 80,000 + 40,000.
      expect(r.totalEnergyDemandWh).toBe(127_500);
    });

    // Case 18 — the schema closes the domain before the engine is reached, so the engine's
    // duration_out_of_range throw is defence in depth (dc-system-schemas.ts:24, .max(99_999)).
    // The direct-call half of this pair is the case-11 assertion at :280 — do not modify it.
    it("should reject durationMinutes 100,000 at the schema, before the engine is called", () => {
      const parsed = dcSystemCalculateInputSchema.safeParse(
        makeCalcInput({
          loads: [{ isContinuous: true, powerWatts: 5000, durationMinutes: 100_000 }],
        }),
      );
      expect(parsed.success).toBe(false);
    });

    // Case 15 residue — NaN on the LIVE engine. tables.ts:199-202 guards it explicitly
    // because every comparison against NaN is false; nothing fired that guard until now.
    it("should throw duration_out_of_range for a NaN duration", () => {
      expectEngineThrow(
        () =>
          engine.computeDcSystemDemand(
            makeCalcInput({
              loads: [{ isContinuous: true, powerWatts: 5000, durationMinutes: NaN }],
            }),
          ),
        "duration_out_of_range",
      );
    });
  });
});
