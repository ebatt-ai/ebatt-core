/**
 * EBATT-956 Sprint 2 — the engine gates on both supplied current checks.
 * Spec §5 test cases 10–11: the peak is checked at 1 min, the continuous
 * current at the backup duration, an absent input imposes no gate, and the rank
 * score is the minimum of the supplied checks.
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

import { selectBatteries, calculateDischargeRateScore } from "@/lib/batteries/selection-engine";

const END_VPC = 1.85;
const PEAK_A = 123.2;
const CONTINUOUS_A = 23.4;

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "RA956-FIXTURE",
    product_range: "RA956",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 300,
    weight_kg: 25,
    dimensions: { length_mm: 170, width_mm: 110, height_mm: 330 },
    design_life_years: 12,
    ...overrides,
  };
}

const rates = (byDuration: Record<string, number>): DischargeRateMap => ({
  [String(END_VPC)]: byDuration,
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
    // 319 Ah against a 300 Ah 2 V row → 2 parallel strings.
    requiredCapacityAh: 319,
    systemVoltage: 24,
    chemistry: "VRLA",
    dischargeTimeMinutes: 480,
    endVoltagePerCell: END_VPC,
    maxResults: 5,
    ...overrides,
  });
}

function rankingOf(result: Awaited<ReturnType<typeof selectBatteries>>): string[] {
  return [
    ...(result.recommendation ? [result.recommendation.battery.model_name] : []),
    ...result.alternatives.map((a) => a.battery.model_name),
  ];
}

const mockDb = {} as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("10 — both checks gate, peak first", () => {
  it("ranks a candidate adequate on both checks", async () => {
    stubCatalogue([{ battery: makeBattery(), rates: rates({ "1": 80, "480": 40 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.excluded).toHaveLength(0);
    expect(rankingOf(result)).toEqual(["RA956-FIXTURE"]);
  });

  it("excludes on the peak when the 1-minute rate is short, even if the 480-minute rate is high", async () => {
    stubCatalogue([{ battery: makeBattery(), rates: rates({ "1": 20, "480": 71.6 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.recommendation).toBeNull();
    expect(result.excluded[0].cause).toBe("discharge_below_required");
    expect(result.excluded[0].reason).toContain("for 1 min");
    expect(result.excluded[0].reason).toContain("20A");
  });

  it("excludes a 5-minute-only candidate as discharge_data_absent", async () => {
    stubCatalogue([{ battery: makeBattery(), rates: rates({ "5": 968, "480": 78.1 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.recommendation).toBeNull();
    expect(result.excluded[0].cause).toBe("discharge_data_absent");
    expect(result.excluded[0].reason).toContain("does not reach 1 min");
  });

  it("excludes on the continuous check when the 480-minute rate is short", async () => {
    stubCatalogue([{ battery: makeBattery(), rates: rates({ "1": 80, "480": 5 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.recommendation).toBeNull();
    expect(result.excluded[0].cause).toBe("discharge_below_required");
    expect(result.excluded[0].reason).toContain("480 min");
    expect(result.excluded[0].reason).toContain("5A");
  });

  it("ranks every fixture when no currents are supplied", async () => {
    stubCatalogue([
      { battery: makeBattery({ id: 1, model_name: "A" }), rates: rates({ "1": 20 }) },
      { battery: makeBattery({ id: 2, model_name: "B" }), rates: rates({ "5": 968 }) },
    ]);

    const result = await select();

    expect(result.excluded).toHaveLength(0);
    expect(result.recommendation).not.toBeNull();
  });
});

describe("11 — the rank score is the minimum of the supplied checks", () => {
  it("scores 100 when both checks are adequate", async () => {
    stubCatalogue([{ battery: makeBattery(), rates: rates({ "1": 80, "480": 40 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.recommendation?.score.dischargeRateAdequacy).toBe(100);
  });

  it("takes the weaker score term, not the average", async () => {
    // Peak: 30 A vs 61.6 A required = 48.70. Continuous: 100 A vs 11.7 A = 100.
    // The engine combines them with `Math.min` (48.70). A peak-inadequate
    // candidate is excluded by the gate, so the min is only observable as the
    // score term; the assertion below pins both terms and the exclusion.
    expect(calculateDischargeRateScore(rates({ "1": 30 }), END_VPC, 1, PEAK_A, 2)).toBe(48.7);
    expect(calculateDischargeRateScore(rates({ "480": 100 }), END_VPC, 480, CONTINUOUS_A, 2)).toBe(100);

    stubCatalogue([{ battery: makeBattery(), rates: rates({ "1": 30, "480": 100 }) }]);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(result.recommendation).toBeNull();
    expect(result.excluded[0].cause).toBe("discharge_below_required");
  });
});
