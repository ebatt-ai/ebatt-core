/**
 * EBATT-976 Sprint 1 — the catalogue-rate data-quality flag in the engine and
 * the schema. Spec §5 test cases 7–12: membership, score and order are
 * unchanged; user batteries and excluded batteries never carry the flag; the
 * optional schema field accepts entries with and without it.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();
const mockGetUserBatteries = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

vi.mock("@/lib/batteries/user-battery-bridge", () => ({
  getUserBatteriesForSelection: (...args: unknown[]) => mockGetUserBatteries(...args),
}));

import { selectBatteries } from "@/lib/batteries/selection-engine";
import {
  rankedBatterySchema,
  selectionResultSchema,
} from "@/lib/batteries/selection-schemas";

const END_VPC = 1.85;
const mockDb = {} as never;

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "Fixture Co",
    model_name: "RA976-FLAGGED",
    product_range: "RA976",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 350,
    weight_kg: 29.1667,
    dimensions: { length_mm: 170, width_mm: 110, height_mm: 330 },
    design_life_years: 12,
    ...overrides,
  };
}

const rates = (byDuration: Record<string, number>): DischargeRateMap => ({
  [String(END_VPC)]: byDuration,
});

/** The 350 Ah row whose 480-minute current implies 756 Ah (2.16x rated). */
const INFLATED_RATES = rates({ "1": 200, "60": 180, "480": 94.5 });
/** A clean 300 Ah row: the worst implied row is 320 Ah at 480 min (1.07x, below the 1.2× limit). */
const CLEAN_300_RATES = rates({ "1": 200, "60": 150, "480": 40 });

const BAT_FLAGGED = makeBattery({ id: 1, model_name: "RA976-FLAGGED" });
const BAT_CLEAN = makeBattery({
  id: 2,
  model_name: "RA976-CLEAN-300",
  nominal_capacity_ah: 300,
  // 20 Wh/kg, below the 350 Ah row's 23.99997: min-max normalization
  // otherwise makes the clean row the weight maximum and the flagged row 0.
  weight_kg: 30,
});

function stubCatalogue(entries: { battery: BatteryRow; rates: DischargeRateMap }[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: entries.map((e) => e.battery),
    pagination: { page: 1, limit: 100, total: entries.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(
    async (_db: unknown, _tenant: string, id: number) => {
      const match = entries.find((e) => e.battery.id === id);
      return match ? { battery: match.battery, discharge_rates: match.rates } : null;
    },
  );
}

type SelectOverrides = Partial<Parameters<typeof selectBatteries>[2]>;

async function select(overrides: SelectOverrides = {}) {
  return selectBatteries(mockDb, EBATT_VISIBILITY, {
    requiredCapacityAh: 319,
    systemVoltage: 108,
    chemistry: "VRLA",
    dischargeTimeMinutes: 480,
    peakCurrentA: 123.2,
    continuousCurrentA: 23.4,
    peakDurationMinutes: 1,
    endVoltagePerCell: END_VPC,
    maxResults: 10,
    ...overrides,
  });
}

function rankingOf(result: Awaited<ReturnType<typeof selectBatteries>>): string[] {
  return [
    ...(result.recommendation ? [result.recommendation.battery.model_name] : []),
    ...result.alternatives.map((a) => a.battery.model_name),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUserBatteries.mockResolvedValue([]);
});

describe("7 — a flagged catalogue battery stays ranked with unchanged arithmetic", () => {
  it("carries dataQuality and the exact pre-spec score and configuration", async () => {
    stubCatalogue([{ battery: BAT_FLAGGED, rates: INFLATED_RATES }]);

    const result = await select();
    const rec = result.recommendation!;

    expect(rec).not.toBeNull();
    expect(result.excluded).toHaveLength(0);
    expect(rec.dataQuality).toEqual({
      code: "catalogue_rate_exceeds_rated_capacity",
      detail:
        "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min.",
    });
    expect(rec.reasoning.join(" ")).not.toContain("Discharge rate meets");
    expect(rec.reasoning).toContain(
      "Discharge adequacy could not be confirmed: the published discharge currents exceed the rated capacity, so the catalogue rate data is under review.",
    );

    expect(rec.score.composite).toBe(98.77);
    expect(rec.score.capacityFit).toBe(97.18);
    expect(rec.score.dischargeRateAdequacy).toBe(100);
    expect(rec.score.weightEfficiency).toBe(100);
    expect(rec.configuration.cellsInSeries).toBe(54);
    expect(rec.configuration.stringsInParallel).toBe(1);
    expect(rec.configuration.providedCapacityAh).toBe(350);
    expect(rec.configuration.capacityMarginPercent).toBeCloseTo(9.717868, 5);
  });
});

describe("8 — ordering is unchanged: a flagged battery outranks a clean 300 Ah row", () => {
  it("keeps the flagged 350 Ah as recommendation and the clean row as alternative", async () => {
    stubCatalogue([
      { battery: BAT_CLEAN, rates: CLEAN_300_RATES },
      { battery: BAT_FLAGGED, rates: INFLATED_RATES },
    ]);

    const result = await select();

    expect(rankingOf(result)).toEqual(["RA976-FLAGGED", "RA976-CLEAN-300"]);
    expect(result.excluded).toHaveLength(0);
    const clean = result.alternatives[0];
    expect(clean.dataQuality).toBeUndefined();
    expect(clean.reasoning.join(" ")).toContain("Discharge rate meets");
  });
});

describe("9 — the predicate judges the battery, not the request's duration", () => {
  it("still flags the battery when the requested discharge is 60 minutes", async () => {
    stubCatalogue([{ battery: BAT_FLAGGED, rates: INFLATED_RATES }]);

    const result = await select({ dischargeTimeMinutes: 60 });
    const rec = result.recommendation!;

    expect(rec).not.toBeNull();
    expect(rec.dataQuality?.code).toBe("catalogue_rate_exceeds_rated_capacity");
    expect(rec.reasoning.join(" ")).not.toContain("Discharge rate meets");
  });
});

describe("10 — a user battery with identical inflated rates is never flagged", () => {
  it("keeps the discharge sentence and the flag stays off user data", async () => {
    stubCatalogue([]);
    mockGetUserBatteries.mockResolvedValue([
      { battery: makeBattery({ id: 2_000_001 }), rates: INFLATED_RATES, sourceId: "ub-1" },
    ]);

    const result = await select({ userId: "user-1" });
    const rec = result.recommendation!;

    expect(rec).not.toBeNull();
    expect(rec.source).toBe("user");
    expect(rec.dataQuality).toBeUndefined();
    expect(rec.reasoning.join(" ")).toContain("Discharge rate meets");
  });
});

describe("12 — A6: an excluded battery keeps its exclusion reason and no flag", () => {
  it("excludes an inflated row that fails the peak check with the formatter's sentence", async () => {
    // 20 A at 1 min cannot carry the 123.2 A peak; the inflated 480-minute row is irrelevant.
    stubCatalogue([{ battery: BAT_FLAGGED, rates: rates({ "1": 20, "60": 180, "480": 94.5 }) }]);

    const result = await select();

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].cause).toBe("discharge_below_required");
    expect(result.excluded[0].reason).toContain("for 1 min");
    expect(result.excluded[0].reason).toContain("20A");
    expect(result.excluded[0].reason).not.toContain("could not be confirmed");
    expect("dataQuality" in result.excluded[0]).toBe(false);
  });
});

describe("11 — the optional dataQuality schema field", () => {
  const baseEntry = {
    battery: makeBattery(),
    score: { composite: 98.77, capacityFit: 97.18, dischargeRateAdequacy: 100, weightEfficiency: 100 },
    configuration: {
      cellsInSeries: 54,
      stringsInParallel: 1,
      totalUnits: 54,
      totalWeightKg: 1575,
      providedCapacityAh: 350,
      capacityMarginPercent: 9.717868,
    },
    reasoning: ["Provides 10% capacity margin with a single string of 54 cells."],
    source: "catalog" as const,
  };

  it("accepts an entry with and without dataQuality", () => {
    expect(rankedBatterySchema.safeParse(baseEntry).success).toBe(true);
    expect(
      rankedBatterySchema.safeParse({
        ...baseEntry,
        dataQuality: {
          code: "catalogue_rate_exceeds_rated_capacity",
          detail: "Published discharge data implies up to 756.0 Ah from a 350 Ah battery.",
        },
      }).success,
    ).toBe(true);
  });

  it("rejects a wrong code literal", () => {
    const parsed = rankedBatterySchema.safeParse({
      ...baseEntry,
      dataQuality: { code: "something_else", detail: "x" },
    });
    expect(parsed.success).toBe(false);
  });

  it("keeps the field on recommendation and alternatives through selectionResultSchema", async () => {
    stubCatalogue([
      { battery: BAT_FLAGGED, rates: INFLATED_RATES },
      { battery: BAT_CLEAN, rates: CLEAN_300_RATES },
    ]);
    const result = await select();
    expect(selectionResultSchema.safeParse(result).success).toBe(true);
    expect(result.recommendation?.dataQuality).toBeDefined();
    expect(result.alternatives[0].dataQuality).toBeUndefined();
  });
});
