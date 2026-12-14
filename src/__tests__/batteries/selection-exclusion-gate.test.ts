/**
 * EBATT-423 — discharge adequacy as an absolute exclusion gate (issue #724).
 *
 * Acceptance matrix for spec §8 A1-A7 plus the two design decisions the plan
 * records as open questions (D1: the gate is inert without a peak current
 * requirement; D2: extrapolated data is not "published" evidence).
 *
 * Lives beside `selection-engine.test.ts` rather than inside it: that file is
 * already 590 lines against the 300-line ceiling in
 * `.claude/rules/quality-gates.md`, which spec §6 itself invokes. Same
 * directory, same mocking idiom, same import surface.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

import {
  selectBatteries,
  getWeightsForContext,
  calculateCapacityFitScore,
  calculateDischargeRateScore,
  calculateWeightEfficiencyScore,
  specificEnergyWhPerKg,
} from "@/lib/batteries/selection-engine";
import {
  requiredCurrentPerBattery,
  requiredCurrentPerString,
} from "@/lib/batteries/discharge-adequacy";
import {
  APPLICATION_TYPES,
  MAX_PRACTICAL_STRINGS,
  UNKNOWN_DATA_SCORE,
} from "@/lib/batteries/selection-schemas";
import { CATALOGUE_RATE_DATA_QUALITY_REASONING } from "@/lib/batteries/selection-reasoning";

// --- Real catalogue fixtures -------------------------------------------------
//
// The discharge rates below are the PRE-CORRECTION production rows (tenant
// `ebatt`, chemistry VRLA, 2 V cells), keyed duration-in-minutes -> amps, as
// captured in `scripts/audit/data/EBATT-408-raw-output.json` and preserved in
// `docs/ops/everexceed-ingest/vrla-replaced-rows-2026-12-12.csv`. They are kept
// as a forced historical series because the exclusion gate's behaviour is what
// is under test; EBATT-978's corrected rows for the same model are added
// separately below. §9 requires real catalogue rows: the
// `compliance-cert-ieee485.test.ts` precedent used `energyCapacity: 21660`, a
// value the engine cannot emit (corrected to 21.7 by EBATT-428 / #746), and
// consequently could not catch regressions.
//
// `weight_kg` / `design_life_years` are not carried by that dump; they are set
// to plausible OPzV values and are used only for the normalization terms, never
// for discharge adequacy.

/** "10 OPzV 1000" — 1000 Ah, 2 V. Amps at 1.75 V/cell. */
const OPZV_1000_AT_175: Record<string, number> = {
  "15": 1554, "30": 1352, "60": 1118, "120": 782, "180": 608,
  "240": 497, "300": 415, "360": 360, "480": 285, "600": 240,
};

/** "10 OPzV 1000" — the same row's amps at 1.80 V/cell. */
const OPZV_1000_AT_180: Record<string, number> = {
  "15": 1348, "30": 1195, "60": 987, "120": 719, "180": 574,
  "240": 469, "300": 397, "360": 349, "480": 280, "600": 238,
};

/** "12 OPzV 1200" — 1200 Ah, 2 V. Amps at 1.75 V/cell. */
const OPZV_1200_AT_175: Record<string, number> = {
  "15": 1865, "30": 1623, "60": 1342, "120": 939, "180": 729,
  "240": 596, "300": 499, "360": 433, "480": 342, "600": 290,
};

/** "16 OPzV 2000" — 2000 Ah, 2 V. Amps at 1.75 V/cell. */
const OPZV_2000_AT_175: Record<string, number> = {
  "15": 2576, "30": 2315, "60": 1927, "120": 1435, "180": 1125,
  "240": 904, "300": 752, "360": 651, "480": 512, "600": 429,
};

const RATES_1000: DischargeRateMap = { "1.75": OPZV_1000_AT_175 };
/**
 * EBATT-994: the same 1000 Ah battery with a watts-shaped 60-minute row (1250 A
 * implies 1250 Ah, 1.25x rated). After the 1.2x recalibration `RATES_1000`
 * (1118 A) no longer fires the catalogue-rate flag, so the data-quality test
 * uses this fixture.
 */
const RATES_1000_WATTS: DischargeRateMap = {
  "1.75": { ...OPZV_1000_AT_175, "60": 1250 },
};
const RATES_1200: DischargeRateMap = { "1.75": OPZV_1200_AT_175 };
const RATES_2000: DischargeRateMap = { "1.75": OPZV_2000_AT_175 };
/** Published data exists, but only at another end voltage. */
const RATES_1000_ONLY_180: DischargeRateMap = { "1.80": OPZV_1000_AT_180 };
/** No published discharge data whatsoever. */
const RATES_NONE: DischargeRateMap = {};

/**
 * EBATT-976: the same 1000 Ah battery with every 600-minute-or-shorter row
 * implying at most 1050 Ah (1.05x rated), so the catalogue-rate data-quality
 * predicate does NOT fire. The old "Discharge rate meets" / "not tabulated" /
 * "not evaluated" assertions live on this forced input. `RATES_1000` (1118 Ah at
 * 60 min = 1.118x) is below EBATT-994's 1.2x limit, so the data-quality line is
 * carried by `RATES_1000_WATTS` (1250 Ah at 60 min = 1.25x).
 */
const RATES_1000_CLEAN: DischargeRateMap = {
  "1.75": {
    "15": 1554, "30": 1352, "60": 1050, "120": 480, "180": 330,
    "240": 250, "300": 200, "360": 167, "480": 125, "600": 100,
  },
};

/** "10 OPzV 1000" corrected at 1.75 V/cell — docs/ops/everexceed-ingest/vrla-correction-discharge.csv (EBATT-978). */
const RATES_1000_CORRECTED: DischargeRateMap = {
  "1.75": { "15": 987, "30": 819, "60": 588, "120": 364, "180": 273,
            "240": 221, "300": 185, "360": 162, "480": 128, "600": 106 },
};
const OPZV_1000_AT_175_CORRECTED_60MIN = 588;

/** Rate the "10 OPzV 1000" row publishes at 1.75 V/cell for 60 minutes. */
const OPZV_1000_AT_175_60MIN = 1118;
/** Rate the "12 OPzV 1200" row publishes at 1.75 V/cell for 60 minutes. */
const OPZV_1200_AT_175_60MIN = 1342;

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "10 OPzV 1000",
    product_range: "OPzV Series",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 1000,
    weight_kg: 70,
    dimensions: { length_mm: 233, width_mm: 210, height_mm: 686 },
    design_life_years: 18,
    ...overrides,
  };
}

const BAT_1000 = makeBattery({ id: 1 });
const BAT_1200 = makeBattery({
  id: 2,
  model_name: "12 OPzV 1200",
  nominal_capacity_ah: 1200,
  weight_kg: 75,
  design_life_years: 20,
});
const BAT_2000 = makeBattery({
  id: 3,
  model_name: "16 OPzV 2000",
  nominal_capacity_ah: 2000,
  weight_kg: 100,
  design_life_years: 22,
});

const mockDb = {} as never;

/** Wire the query mocks so `selectBatteries` sees exactly these candidates. */
function stubCatalogue(entries: { battery: BatteryRow; rates: DischargeRateMap }[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: entries.map((e) => e.battery),
    pagination: { page: 1, limit: 100, total: entries.length, total_pages: 1 },
  });
  // `selectBatteries` sorts by proximity to the required capacity before
  // fetching rates, so resolve by id rather than by call order.
  mockGetBatteryById.mockImplementation(
    async (_db: unknown, _tenant: string, id: number) => {
      const match = entries.find((e) => e.battery.id === id);
      return match ? { battery: match.battery, discharge_rates: match.rates } : null;
    },
  );
}

type SelectOverrides = Partial<Parameters<typeof selectBatteries>[2]>;

async function select(
  overrides: SelectOverrides = {},
  opts?: Parameters<typeof selectBatteries>[3],
) {
  const base = {
    requiredCapacityAh: 900,
    systemVoltage: 48,
    chemistry: "VRLA" as const,
    dischargeTimeMinutes: 60,
    // EBATT-443: stated explicitly, not defaulted. Every fixture above is a
    // verbatim catalogue row published AT 1.75 V/cell, and this file's subject
    // is the exclusion gate, not which column the default selects. The VRLA
    // default moved 1.75 -> 1.85 (ADR-019 (a)); pinning the request here keeps
    // these cases exercising the published rows they were built from. The
    // default itself is pinned in `selection-end-voltage-defaults.test.ts`.
    endVoltagePerCell: 1.75,
    maxResults: 5,
  };
  return selectBatteries(
    mockDb,
    EBATT_VISIBILITY,
    {
      ...base,
      // EBATT-956 Sprint 2: the peak is checked at the peak duration (default 1
      // min). Every pre-spec case expected the peak at dischargeTimeMinutes, so
      // derive it from the effective input; the 1-minute behaviour has its own
      // cases in `selection-two-gates.test.ts`.
      peakDurationMinutes: overrides.peakDurationMinutes ?? overrides.dischargeTimeMinutes ?? base.dischargeTimeMinutes,
      ...overrides,
    },
    opts,
  );
}

function returnedModels(result: Awaited<ReturnType<typeof selectBatteries>>): string[] {
  return [
    ...(result.recommendation ? [result.recommendation.battery.model_name] : []),
    ...result.alternatives.map((a) => a.battery.model_name),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
});

// --- A1: below-required published rate is excluded, not ranked ---------------

describe("A1 — a candidate below the required current is excluded", () => {
  it("removes it from the ranked set and reports it with the required current and duration", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 1 string (900 Ah required, 1000 Ah battery) → required = peak = 1500 A.
    // The published row delivers 1118 A at 1.75 V/cell for 60 min.
    const result = await select({ peakCurrentA: 1500 });

    expect(result.recommendation).toBeNull();
    expect(result.alternatives).toHaveLength(0);
    expect(result.excluded).toHaveLength(1);

    const [excluded] = result.excluded;
    expect(excluded.cause).toBe("discharge_below_required");
    expect(excluded.batteryId).toBe(BAT_1000.id);
    expect(excluded.modelName).toBe("10 OPzV 1000");
    expect(excluded.manufacturer).toBe("EverExceed");
    expect(excluded.source).toBe("catalog");
    // Names the required current, the duration, and the rate actually published.
    expect(excluded.reason).toContain("1500");
    expect(excluded.reason).toContain("60 min");
    expect(excluded.reason).toContain(String(OPZV_1000_AT_175_60MIN));
  });

  it("keeps the meeting candidate and excludes only the failing one", async () => {
    stubCatalogue([
      { battery: BAT_1000, rates: RATES_1000 },
      { battery: BAT_1200, rates: RATES_1200 },
    ]);

    // Required 1200 A per string, between what the two rows publish at 60 min.
    expect(OPZV_1000_AT_175_60MIN).toBeLessThan(1200);
    expect(OPZV_1200_AT_175_60MIN).toBeGreaterThan(1200);

    const result = await select({ peakCurrentA: 1200 });

    expect(returnedModels(result)).toEqual(["12 OPzV 1200"]);
    expect(result.excluded.map((e) => e.modelName)).toEqual(["10 OPzV 1000"]);
  });

  it("excludes the corrected 10 OPzV 1000 above its published 588 A at 60 min (EBATT-978)", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_CORRECTED }]);

    expect(OPZV_1000_AT_175_CORRECTED_60MIN).toBe(588);

    const excluded = await select({ peakCurrentA: 600 });
    expect(excluded.recommendation).toBeNull();
    expect(excluded.excluded).toHaveLength(1);
    expect(excluded.excluded[0].cause).toBe("discharge_below_required");
    expect(excluded.excluded[0].reason).toContain("588");

    const admitted = await select({ peakCurrentA: 580 });
    expect(returnedModels(admitted)).toEqual(["10 OPzV 1000"]);
    expect(admitted.excluded).toHaveLength(0);
  });

  it("returns every exclusion, never truncated by maxResults", async () => {
    stubCatalogue([
      { battery: BAT_1000, rates: RATES_1000 },
      { battery: BAT_1200, rates: RATES_1200 },
      { battery: BAT_2000, rates: RATES_2000 },
    ]);

    // 4000 A per string is beyond every published row here.
    const result = await select({ peakCurrentA: 4000, maxResults: 1 });

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(3);
  });
});

// --- A2: absent data fails exactly like inadequate ---------------------------

describe("A2 — a candidate with no published data at the required voltage/duration is excluded", () => {
  // EBATT-443 Sprint 2: all three cases share `cause: "discharge_data_absent"`
  // but no longer share a sentence — that was the defect. Each case therefore
  // carries its own exact `basis` and full expected `reason`, asserted with
  // `toBe`. This TIGHTENS the previous `toContain("No published discharge
  // data")`, which passed for all three and so could not tell them apart; it is
  // not loosened to absorb the wording change (spec §8).
  //
  // 900 Ah required against a 1000 Ah row is 1 string, so `peakCurrentA: 500`
  // is 500 A per string in every case below.
  const cases: {
    name: string;
    rates: DischargeRateMap;
    durationMinutes: number;
    expectedBasis: string;
    expectedReason: string;
  }[] = [
    {
      name: "no discharge data at all",
      rates: RATES_NONE,
      durationMinutes: 60,
      expectedBasis: "no-rates",
      expectedReason:
        "500A peak for 60 min; with 1 string: 500A per string. Peak check: " +
        "No published discharge data for this battery at any end voltage; " +
        "500A per string cannot be guaranteed. Continuous check: not evaluated " +
        "(no continuous current supplied).",
    },
    {
      name: "data only at another end voltage",
      rates: RATES_1000_ONLY_180,
      durationMinutes: 60,
      expectedBasis: "no-rates-at-voltage",
      expectedReason:
        "500A peak for 60 min; with 1 string: 500A per string. Peak check: " +
        "No published discharge rows at 1.75 V/cell — this battery publishes " +
        "discharge data, but not at the selected end voltage; " +
        "500A per string cannot be guaranteed. Continuous check: not evaluated " +
        "(no continuous current supplied).",
    },
    {
      // Published range is 15-600 min; 900 exceeds even the 20% window (720).
      name: "duration outside the interpolatable range",
      rates: RATES_1000,
      durationMinutes: 900,
      expectedBasis: "duration-out-of-range",
      expectedReason:
        "500A peak for 900 min; with 1 string: 500A per string. Peak check: " +
        "Published discharge data at 1.75 V/cell does not reach 900 min; " +
        "500A per string cannot be guaranteed. Continuous check: not evaluated " +
        "(no continuous current supplied).",
    },
  ];

  it.each(cases)(
    "excludes when there is $name, and says which of the three it was",
    async ({ rates, durationMinutes, expectedBasis, expectedReason }) => {
      stubCatalogue([{ battery: BAT_1000, rates }]);

      const result = await select({ peakCurrentA: 500, dischargeTimeMinutes: durationMinutes });

      expect(result.recommendation).toBeNull();
      expect(result.excluded).toHaveLength(1);
      expect(result.excluded[0].cause).toBe("discharge_data_absent");
      expect(result.excluded[0].basis).toBe(expectedBasis);
      expect(result.excluded[0].reason).toBe(expectedReason);
    },
  );

  it("does not admit a no-data candidate at the NO_DISCHARGE_DATA_SCORE placeholder", async () => {
    // The old soft path scored this 30 and let it through. Prove the score
    // still says 30 (§3.5 keeps it for ranking) while eligibility says no.
    expect(calculateDischargeRateScore(RATES_NONE, 1.75, 60, 500, 1)).toBe(30);

    stubCatalogue([{ battery: BAT_1000, rates: RATES_NONE }]);
    const result = await select({ peakCurrentA: 500 });
    expect(returnedModels(result)).toEqual([]);
  });
});

// --- A3: the boundary is inclusive ------------------------------------------

describe("A3 — exactRate === requiredPerString is eligible", () => {
  it("admits a candidate that exactly meets the requirement", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    const result = await select({ peakCurrentA: OPZV_1000_AT_175_60MIN });

    expect(returnedModels(result)).toEqual(["10 OPzV 1000"]);
    expect(result.excluded).toHaveLength(0);
  });

  it("admits one epsilon below and excludes one epsilon above", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    const below = await select({ peakCurrentA: OPZV_1000_AT_175_60MIN - 0.01 });
    expect(returnedModels(below)).toEqual(["10 OPzV 1000"]);
    expect(below.excluded).toHaveLength(0);

    const above = await select({ peakCurrentA: OPZV_1000_AT_175_60MIN + 0.01 });
    expect(returnedModels(above)).toEqual([]);
    expect(above.excluded[0].cause).toBe("discharge_below_required");
  });

  it("applies the boundary per string, not per battery", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 1500 Ah required against a 1000 Ah battery → 2 strings.
    const result = await select({
      requiredCapacityAh: 1500,
      peakCurrentA: OPZV_1000_AT_175_60MIN * 2,
    });

    expect(result.recommendation?.configuration.stringsInParallel).toBe(2);
    expect(result.excluded).toHaveLength(0);
  });
});

// --- A4: MAX_PRACTICAL_STRINGS is an exclusion, not a penalty ----------------

describe("A4 — a candidate above MAX_PRACTICAL_STRINGS is excluded", () => {
  it("excludes it even when its discharge data is fully adequate", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 5000 Ah required against 1000 Ah → 5 strings, above the maximum of 4.
    // Required current is only 200 A per string against a published 1118 A, so
    // the discharge gate cannot be what removes it.
    const result = await select({ requiredCapacityAh: 5000, peakCurrentA: 1000 });

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].cause).toBe("parallel_strings_exceeded");
    expect(result.excluded[0].reason).toContain("5 parallel strings");
    expect(result.excluded[0].reason).toContain(String(MAX_PRACTICAL_STRINGS));
  });

  it("admits a candidate at exactly MAX_PRACTICAL_STRINGS", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    const result = await select({ requiredCapacityAh: 4000, peakCurrentA: 1000 });

    expect(result.recommendation?.configuration.stringsInParallel).toBe(
      MAX_PRACTICAL_STRINGS,
    );
    expect(result.excluded).toHaveLength(0);
  });
});

// --- A5: the §2 inversion, across all six shipped profiles -------------------

describe("A5 — the §2 scenario inverts in every application profile", () => {
  // Spec §2 illustrates the defect with a candidate delivering 40% of the
  // required current. With real catalogue rows the per-string comparand and the
  // 4-string cap bound how far apart two rows can be, so the fixture below sits
  // at ~64% instead. The property under test is the one §2 asserts, and it is
  // checked directly rather than assumed: under today's weighted composite the
  // inadequate candidate WINS in all six profiles; under the gate it is absent.
  const REQUIRED_AH = 1001; // forces 2 strings for the 1000 Ah row, 1 for the 1200
  const PEAK_A = 2100;

  // A: "12 OPzV 1200" — 1 string, so it must deliver 2100 A and publishes 1342.
  //    Best-in-class on capacity fit; given the best weight and design life.
  // B: "10 OPzV 1000" — 2 strings, so it must deliver 1050 A and publishes 1118.
  const BAT_A = makeBattery({
    id: 2,
    model_name: "12 OPzV 1200",
    nominal_capacity_ah: 1200,
    weight_kg: 68,
    design_life_years: 20,
  });
  const BAT_B = makeBattery({
    id: 1,
    model_name: "10 OPzV 1000",
    nominal_capacity_ah: 1000,
    weight_kg: 70,
    design_life_years: 18,
  });

  type Profile = (typeof APPLICATION_TYPES)[number] | undefined;
  const profiles: Profile[] = [undefined, ...APPLICATION_TYPES];

  it("today's composite would rank the inadequate candidate first in all six profiles", () => {
    const whPerKg = [specificEnergyWhPerKg(BAT_A), specificEnergyWhPerKg(BAT_B)];

    const soft = (
      bat: BatteryRow,
      rates: DischargeRateMap,
      strings: number,
      applicationType?: Profile,
    ) => {
      const w = getWeightsForContext(applicationType);
      const provided = bat.nominal_capacity_ah * strings;
      return (
        w.capacityFit * calculateCapacityFitScore(REQUIRED_AH, provided, strings) +
        w.dischargeRate *
          calculateDischargeRateScore(rates, 1.75, 60, PEAK_A, strings) +
        w.weightEfficiency *
          calculateWeightEfficiencyScore(specificEnergyWhPerKg(bat), whPerKg)
      );
    };

    for (const profile of profiles) {
      const scoreA = soft(BAT_A, RATES_1200, 1, profile);
      const scoreB = soft(BAT_B, RATES_1000, 2, profile);
      expect(scoreA).toBeGreaterThan(scoreB);
    }

    // And A really is short of the requirement it must meet.
    expect(calculateDischargeRateScore(RATES_1200, 1.75, 60, PEAK_A, 1)).toBeLessThan(100);
    expect(calculateDischargeRateScore(RATES_1000, 1.75, 60, PEAK_A, 2)).toBe(100);
  });

  it.each(profiles)(
    "excludes the inadequate candidate and returns the adequate one (profile: %s)",
    async (applicationType) => {
      stubCatalogue([
        { battery: BAT_A, rates: RATES_1200 },
        { battery: BAT_B, rates: RATES_1000 },
      ]);

      const result = await select({
        requiredCapacityAh: REQUIRED_AH,
        peakCurrentA: PEAK_A,
        applicationType,
      });

      expect(returnedModels(result)).toEqual(["10 OPzV 1000"]);
      expect(result.excluded.map((e) => e.modelName)).toEqual(["12 OPzV 1200"]);
      expect(result.excluded[0].cause).toBe("discharge_below_required");
    },
  );
});

// --- A6: ranking among eligible candidates is unchanged ---------------------

describe("A6 — exclusion does not perturb the surviving candidates' scores", () => {
  it("normalizes weight efficiency over the full pre-exclusion candidate set", async () => {
    const entries = [
      // Excluded (no data at 1.75 V/cell) AND holder of the best Wh/kg and life.
      { battery: BAT_2000, rates: RATES_1000_ONLY_180 },
      { battery: BAT_1200, rates: RATES_1200 },
      { battery: BAT_1000, rates: RATES_1000 },
    ];

    stubCatalogue(entries);
    const gated = await select({ peakCurrentA: 1000 });

    stubCatalogue(entries);
    // Gate inert (D1) → nothing is excluded, so this run's normalization set is
    // definitionally the full candidate set.
    const ungated = await select({});

    expect(gated.excluded.map((e) => e.modelName)).toEqual(["16 OPzV 2000"]);
    expect(ungated.excluded).toHaveLength(0);

    const byModel = (r: Awaited<ReturnType<typeof selectBatteries>>) =>
      new Map(
        [r.recommendation!, ...r.alternatives].map((b) => [b.battery.model_name, b.score]),
      );
    const gatedScores = byModel(gated);
    const ungatedScores = byModel(ungated);

    for (const model of ["12 OPzV 1200", "10 OPzV 1000"]) {
      expect(gatedScores.get(model)!.weightEfficiency).toBe(
        ungatedScores.get(model)!.weightEfficiency,
      );
      expect(gatedScores.get(model)!.capacityFit).toBe(
        ungatedScores.get(model)!.capacityFit,
      );
    }

    // If the excluded candidate had been dropped before normalization, the best
    // survivor would have been rescaled to 100. ADR-0009 / EBATT-524: design
    // life is no longer scored, so the surviving normalised term carries the
    // proof — now pinned EXACTLY against the three-member set.
    const fullSet = [BAT_2000, BAT_1200, BAT_1000].map(specificEnergyWhPerKg);
    expect(gatedScores.get("12 OPzV 1200")!.weightEfficiency).toBe(
      calculateWeightEfficiencyScore(specificEnergyWhPerKg(BAT_1200), fullSet),
    );
    expect(gatedScores.get("12 OPzV 1200")!.weightEfficiency).toBe(30);
    expect(gatedScores.get("12 OPzV 1200")!.weightEfficiency).toBeLessThan(100);
  });
});

// --- A7: no unexplained dischargeRateAdequacy reaches the user --------------

describe("A7 — every returned candidate carries a discharge statement", () => {
  it("states adequacy for a candidate that meets the requirement", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_CLEAN }]);

    const result = await select({ peakCurrentA: 1000 });
    const reasoning = result.recommendation!.reasoning;

    expect(reasoning.some((r) => r.includes("Discharge rate meets"))).toBe(true);
    expect(reasoning.some((r) => r.includes("1050A available"))).toBe(true);
  });

  it("replaces that sentence and carries the flag for a battery whose published currents exceed its capacity (EBATT-976)", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_WATTS }]);

    const result = await select({ peakCurrentA: 1000 });
    const recommended = result.recommendation!;

    expect(recommended.dataQuality?.code).toBe("catalogue_rate_exceeds_rated_capacity");
    expect(recommended.reasoning.some((r) => r.includes("Discharge rate meets"))).toBe(false);
    expect(recommended.reasoning).toContain(CATALOGUE_RATE_DATA_QUALITY_REASONING);
  });

  it("states that adequacy was not evaluated when the score sits in the old silent band", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_CLEAN }]);

    const result = await select({});
    const recommended = result.recommendation!;

    // 50 is inside the 40-99 band that previously produced no reason at all.
    expect(recommended.score.dischargeRateAdequacy).toBe(UNKNOWN_DATA_SCORE);
    expect(
      recommended.reasoning.some((r) => r.includes("discharge adequacy was not evaluated")),
    ).toBe(true);
  });

  it("gives every returned candidate exactly one discharge statement", async () => {
    stubCatalogue([
      { battery: BAT_1000, rates: RATES_1000 },
      { battery: BAT_1200, rates: RATES_1200 },
    ]);

    const result = await select({ peakCurrentA: 1000 });
    for (const ranked of [result.recommendation!, ...result.alternatives]) {
      const discharge = ranked.reasoning.filter(
        (r) => r.includes("Discharge rate") || r.includes("discharge"),
      );
      expect(discharge).toHaveLength(1);
    }
  });
});

// --- D1: the gate is inert without a peak current requirement ---------------

describe("D1 — no peakCurrentA means no discharge exclusion", () => {
  it("returns every candidate, including ones with no discharge data at all", async () => {
    stubCatalogue([
      { battery: BAT_1000, rates: RATES_NONE },
      { battery: BAT_1200, rates: RATES_1200 },
    ]);

    const result = await select({});

    expect(returnedModels(result).sort()).toEqual(["10 OPzV 1000", "12 OPzV 1200"]);
    expect(result.excluded).toHaveLength(0);
  });
});

// --- D2: extrapolated data is not published evidence (OPEN-2) ---------------

describe("D2 — extrapolated rates do not satisfy the gate", () => {
  it("excludes a candidate whose rate is extrapolated past the published range", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // Published range is 15-600 min. 700 min is inside the engine's 20%
    // extrapolation window (720) but outside anything the manufacturer published.
    const result = await select({ dischargeTimeMinutes: 700, peakCurrentA: 100 });

    expect(result.recommendation).toBeNull();
    expect(result.excluded[0].cause).toBe("discharge_data_absent");

    // The soft score would have admitted it at 100 — this is the gap the gate closes.
    expect(calculateDischargeRateScore(RATES_1000, 1.75, 700, 100, 1)).toBe(100);
  });

  it("admits a non-tabulated duration on the published lower bound (60 min), never on the chord", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 45 min sits between the published 30-min (1352 A) and 60-min (1118 A) rows.
    // The gate resolves it in "conservative" mode, so it admits on the published
    // 60-min rate of 1118 A ≥ 1000 A — NOT on the chord. "interpolated" is not in
    // GATE_ELIGIBLE_BASES and is structurally unreachable through the gate.
    const result = await select({ dischargeTimeMinutes: 45, peakCurrentA: 1000 });

    expect(returnedModels(result)).toEqual(["10 OPzV 1000"]);
    expect(result.excluded).toHaveLength(0);
  });
});

// --- D3: the gate never admits on the interpolated chord --------------------

describe("D3 — a non-tabulated duration is gated on the published lower bound", () => {
  // Discharge current falls convexly with duration, so the straight chord
  // between two published points lies ABOVE the manufacturer's curve. Proven
  // below from published points only — no curve fit, no assumed exponent.
  it("the chord provably overstates the manufacturer's own published rates", () => {
    const chordAt = (lo: number, hi: number, target: number) =>
      OPZV_1000_AT_175[String(lo)] +
      ((target - lo) / (hi - lo)) *
        (OPZV_1000_AT_175[String(hi)] - OPZV_1000_AT_175[String(lo)]);

    // Interpolating across a published point must reproduce it if the curve
    // were linear. It does not — the chord always lands high.
    expect(chordAt(30, 120, 60)).toBeGreaterThan(OPZV_1000_AT_175["60"]);
    expect(chordAt(60, 180, 120)).toBeGreaterThan(OPZV_1000_AT_175["120"]);
    expect(chordAt(15, 60, 30)).toBeGreaterThan(OPZV_1000_AT_175["30"]);
  });

  it("excludes a candidate whose chord clears the requirement but whose published bound does not", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 45 min brackets 30 min (1352 A) and 60 min (1118 A).
    // Chord at 45 min = 1235 A; the published bound at 60 min = 1118 A.
    // 1200 A sits between them: admitted on the chord, excluded on the bound.
    const CHORD_AT_45MIN = (1352 + 1118) / 2;
    expect(CHORD_AT_45MIN).toBeGreaterThan(1200);
    expect(OPZV_1000_AT_175_60MIN).toBeLessThan(1200);

    const result = await select({ dischargeTimeMinutes: 45, peakCurrentA: 1200 });

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].cause).toBe("discharge_below_required");

    // The reason must not present the computed chord as a published number.
    expect(result.excluded[0].reason).not.toContain(String(CHORD_AT_45MIN));
    expect(result.excluded[0].reason).toContain(String(OPZV_1000_AT_175_60MIN));
    expect(result.excluded[0].reason).toContain("60 min");
    expect(result.excluded[0].reason).toContain("not tabulated");
  });

  it("leaves the ranking score on the chord, so exclusion does not perturb it (A6)", () => {
    // The score still sees 1235 A >= 1200 A and returns a full 100. This is the
    // asymmetry the fix depends on: estimate for ranking, bound for eligibility.
    expect(calculateDischargeRateScore(RATES_1000, 1.75, 45, 1200, 1)).toBe(100);
  });

  it("gates the corrected 10 OPzV 1000 on its 588 A bound, not the 703.5 A chord (EBATT-978)", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_CORRECTED }]);

    // 45 min brackets the corrected 30-min 819 A and 60-min 588 A rows.
    const CHORD_AT_45MIN_CORRECTED = (819 + 588) / 2;
    expect(CHORD_AT_45MIN_CORRECTED).toBe(703.5);
    expect(calculateDischargeRateScore(RATES_1000_CORRECTED, 1.75, 45, 650, 1)).toBe(100);

    const result = await select({ dischargeTimeMinutes: 45, peakCurrentA: 650 });
    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].cause).toBe("discharge_below_required");
    expect(result.excluded[0].reason).toContain("588");
    expect(result.excluded[0].reason).toContain("not tabulated");
  });

  it("still admits when the published lower bound itself clears the requirement", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);

    // 1000 A is under the 60-min published 1118 A, so the bound alone proves it.
    const result = await select({ dischargeTimeMinutes: 45, peakCurrentA: 1000 });

    expect(returnedModels(result)).toEqual(["10 OPzV 1000"]);
    expect(result.excluded).toHaveLength(0);

    // EBATT-976: a flagged row's discharge disclosure is deliberately replaced,
    // so the "not tabulated" assertion moves to a clean forced input. Since
    // EBATT-994's 1.2x limit `RATES_1000` itself is no longer flagged.
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000_CLEAN }]);
    const clean = await select({ dischargeTimeMinutes: 45, peakCurrentA: 1000 });
    expect(returnedModels(clean)).toEqual(["10 OPzV 1000"]);
    expect(clean.excluded).toHaveLength(0);
    expect(
      clean.recommendation!.reasoning.some((r) => r.includes("not tabulated")),
    ).toBe(true);
  });
});

// --- OPEN-1: the comparand is injected, not inlined -------------------------

describe("OPEN1 — the required-current comparand is genuinely injected", () => {
  it("yields different eligibility under the per-battery resolver", async () => {
    const input = { requiredCapacityAh: 1500, peakCurrentA: 2000 } as const;

    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const perString = await select(input, {
      requiredCurrentResolver: requiredCurrentPerString,
    });

    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const perBattery = await select(input, {
      requiredCurrentResolver: requiredCurrentPerBattery,
    });

    // 2 strings → 1000 A per string, met by the published 1118 A.
    expect(returnedModels(perString)).toEqual(["10 OPzV 1000"]);
    expect(perString.excluded).toHaveLength(0);

    // Per battery → the full 2000 A, which the published row cannot deliver.
    expect(returnedModels(perBattery)).toEqual([]);
    expect(perBattery.excluded[0].cause).toBe("discharge_below_required");
  });

  it("describes the comparand it actually used", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const perBattery = await select(
      { requiredCapacityAh: 1500, peakCurrentA: 2000 },
      { requiredCurrentResolver: requiredCurrentPerBattery },
    );
    expect(perBattery.excluded[0].reason).toContain("per battery");
    expect(perBattery.excluded[0].reason).not.toContain("per string");

    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const perString = await select({ peakCurrentA: 5000 });
    expect(perString.excluded[0].reason).toContain("per string");
  });

  it("defaults to the per-string comparand", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const withoutOpts = await select({ requiredCapacityAh: 1500, peakCurrentA: 2000 });
    expect(returnedModels(withoutOpts)).toEqual(["10 OPzV 1000"]);
  });
});

// --- SHAPE: excluded is always an array -------------------------------------

describe("SHAPE — excluded is present on every return path", () => {
  it("is [] when no compatible voltages exist", async () => {
    const result = await select({ systemVoltage: 7 });
    expect(result.excluded).toEqual([]);
  });

  it("is [] when no battery matches chemistry and voltage", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 100, total: 0, total_pages: 0 },
    });
    const result = await select({ chemistry: "VLA" });
    expect(result.excluded).toEqual([]);
  });

  it("is [] when every candidate is eligible", async () => {
    stubCatalogue([{ battery: BAT_1000, rates: RATES_1000 }]);
    const result = await select({ peakCurrentA: 1000 });
    expect(result.excluded).toEqual([]);
  });
});
