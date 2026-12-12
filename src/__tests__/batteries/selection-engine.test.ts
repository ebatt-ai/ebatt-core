/**
 * Tests for battery selection engine (EBATT-006A).
 * Covers: voltage compatibility, individual scoring functions,
 * configuration computation, and full selectBatteries integration.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";

// Mock queries — getBatteries and getBatteryById
const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

import {
  findCompatibleVoltages,
  findCompatibleVoltageFits,
  evaluateVoltageFit,
  resolveSeriesCount,
  computeConfiguration,
  calculateCapacityFitScore,
  calculateDischargeRateScore,
  calculateWeightEfficiencyScore,
  selectBatteries,
} from "@/lib/batteries/selection-engine";
import * as engine from "@/lib/batteries/selection-engine";
import {
  appliedWeightsSchema,
  configurationSchema,
  NOMINAL_VOLTAGE_TOLERANCE_PERCENT,
  scoreSchema,
} from "@/lib/batteries/selection-schemas";

// --- Test data ---

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "EV2-200",
    product_range: "EV Series",
    chemistry: "VRLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 200,
    weight_kg: 15,
    dimensions: { length_mm: 200, width_mm: 150, height_mm: 300 },
    design_life_years: 12,
    ...overrides,
  };
}

const RATES_WITH_DATA: DischargeRateMap = {
  "1.75": {
    "5": 450,
    "10": 310,
    "15": 250,
    "30": 160,
    "60": 95,
    "120": 55,
    "180": 40,
    "360": 22,
  },
};

const EMPTY_RATES: DischargeRateMap = {};

// --- findCompatibleVoltages ---

describe("findCompatibleVoltages", () => {
  it("returns [2.0, 3.2, 6.0, 12.0] for 48V", () => {
    const result = findCompatibleVoltages(48);
    expect(result).toEqual([2.0, 3.2, 6.0, 12.0]);
  });

  it("returns [2.0, 3.2, 6.0, 12.0] for 110V (ADR-0008 window)", () => {
    // OVERTURNS the pre-EBATT-500 assertion `[2.0]`, explicitly and by name.
    // ADR-0008: compatibility is a +/-5% window on the REALISED series voltage,
    // not exact divisibility of a nominal label. 9 x 12 = 108 V is 1.82% off
    // 110 V — the bank the field actually builds — so the 6 V and 12 V
    // monoblocs the old ratio test rejected are compatible.
    const result = findCompatibleVoltages(110);
    expect(result).toEqual([2.0, 3.2, 6.0, 12.0]);
  });

  it("returns [2.0, 3.2, 6.0, 12.0] for 125V (ADR-0008 window)", () => {
    // OVERTURNS the pre-EBATT-500 assertion `[]`, explicitly and by name.
    // 125 V is DEFAULTS.SYSTEM_VOLTAGE, and under exact divisibility it made
    // the engine return zero candidates: 125/2 = 62.5, 125/6 = 20.83,
    // 125/12 = 10.42, 125/3.2 = 39.06 — nothing divided evenly. Under the
    // window, 63 x 2 = 126 V (0.80%), 39 x 3.2 = 124.8 V (0.16%),
    // 21 x 6 = 126 V (0.80%) and 10 x 12 = 120 V (4.00%) all land inside +/-5%.
    const result = findCompatibleVoltages(125);
    expect(result).toEqual([2.0, 3.2, 6.0, 12.0]);
  });

  it("returns [2.0, 6.0, 12.0] for 24V", () => {
    // 24/2 = 12, 24/6 = 4, 24/12 = 2, 24/3.2 = 7.5
    const result = findCompatibleVoltages(24);
    expect(result).toEqual([2.0, 6.0, 12.0]);
  });

  it("returns [2.0, 3.2] for 16V", () => {
    // 16/3.2 = 5.0 (exact), 16/2 = 8 (exact), 16/6 = 2.666
    const result = findCompatibleVoltages(16);
    expect(result).toEqual([2.0, 3.2]);
  });

  it("returns empty for impossible system voltage", () => {
    const result = findCompatibleVoltages(7);
    expect(result).toEqual([]);
  });
});

// --- evaluateVoltageFit / resolveSeriesCount (the window itself) ---

describe("evaluateVoltageFit / resolveSeriesCount (ADR-0008 window)", () => {
  it("pins the feasible band both edges keep the tolerance inside [4.00%, 6.67%)", () => {
    // The band is fixed by committed behaviour, not preference (EBATT-500 §2.2):
    // LOWER edge — 12 V at 125 V realises 10 x 12 = 120 V, 4.00% low. A tolerance
    // below this leaves the ST Range unreachable at DEFAULTS.SYSTEM_VOLTAGE, the
    // defect ADR-0008 exists to fix.
    const low = evaluateVoltageFit(125, 12);
    expect(low.deviationPercent).toBeCloseTo(4, 2);
    expect(low.compatible).toBe(true);

    // UPPER edge — 3.2 V at 24 V realises 8 x 3.2 = 25.6 V, 6.67% high. At or above
    // this the window silently admits LiFePO4 at 24 V and breaks the 24 V assertion
    // above, which no ruling overturns.
    const high = evaluateVoltageFit(24, 3.2);
    // 6.666666666666672 — NOT 6.67. Precision 2 is required; 3 fails.
    expect(high.deviationPercent).toBeCloseTo(6.67, 2);
    expect(high.compatible).toBe(false);

    // The chosen tolerance sits strictly inside that band.
    expect(NOMINAL_VOLTAGE_TOLERANCE_PERCENT).toBeGreaterThanOrEqual(4);
    expect(NOMINAL_VOLTAGE_TOLERANCE_PERCENT).toBeLessThan(6.67);
  });

  it("reports the realised series voltage, not the nominal label", () => {
    // 9 x 12 = 108 V — the exact bank ADR-0008 §Context describes by hand.
    expect(evaluateVoltageFit(110, 12)).toMatchObject({
      seriesCount: 9,
      realisedVoltage: 108,
    });
    // 63 x 2 = 126 V. Math.round(62.5) = 63 (half away from zero) and
    // ai-battery-recommendation.test.ts pins that 63 — do not "tidy" the rounding.
    expect(evaluateVoltageFit(125, 2)).toMatchObject({
      seriesCount: 63,
      realisedVoltage: 126,
    });
    // 10 x 12 = 120 V, the 4.00% fit that makes the 125 V default work at all.
    expect(evaluateVoltageFit(125, 12)).toMatchObject({
      seriesCount: 10,
      realisedVoltage: 120,
    });
    // These three realised voltages are exact doubles, so equality is safe HERE
    // and only here: 3.2 V realises 108.80000000000001 at 110 V, not 108.8.
  });

  it("resolveSeriesCount is the only definition of the count (ADR-0008)", () => {
    // computeConfiguration used to compute this independently with its own
    // Math.round. If someone reintroduces a second definition, this fails.
    for (const systemVoltage of [24, 48, 110, 125, 220]) {
      const fits = findCompatibleVoltageFits(systemVoltage);
      // Non-vacuity guard: an empty loop proves nothing. Do not remove.
      expect(fits.length).toBeGreaterThan(0);
      for (const fit of fits) {
        const config = computeConfiguration(
          systemVoltage,
          fit.batteryVoltage,
          200,
          200,
          15,
        );
        expect(config.cellsInSeries).toBe(fit.seriesCount);
      }
    }
  });

  it("clamps the series count to >= 1, closing the cellsInSeries: 0 violation", () => {
    // Bare Math.round returns 0 when systemVoltage < batteryVoltage / 2. That was
    // reachable before EBATT-500 (the old ratio test admitted V/v < 0.01) and
    // produced cellsInSeries: 0 / totalUnits: 0, violating configurationSchema.
    expect(resolveSeriesCount(2, 12)).toBe(1);
    expect(Math.round(2 / 12)).toBe(0); // what it would be without the clamp

    const config = computeConfiguration(2, 12, 100, 100, 5);
    expect(config.cellsInSeries).toBe(1);
    expect(config.totalUnits).toBeGreaterThanOrEqual(1);
    // The point of the clamp: the result is now a VALID Configuration.
    expect(() => configurationSchema.parse(config)).not.toThrow();
  });
});

// --- computeConfiguration ---

describe("computeConfiguration", () => {
  it("computes 24 cells x 1 string for 48V/2.0V/250Ah battery with 200Ah required", () => {
    const config = computeConfiguration(48, 2.0, 200, 250, 15);
    expect(config.cellsInSeries).toBe(24);
    expect(config.stringsInParallel).toBe(1);
    expect(config.totalUnits).toBe(24);
    expect(config.providedCapacityAh).toBe(250);
    expect(config.capacityMarginPercent).toBe(25);
    expect(config.totalWeightKg).toBe(360); // 15 * 24
  });

  it("computes 4 cells x 3 strings for 48V/12V/80Ah battery with 200Ah required", () => {
    const config = computeConfiguration(48, 12.0, 200, 80, 30);
    expect(config.cellsInSeries).toBe(4);
    expect(config.stringsInParallel).toBe(3);
    expect(config.totalUnits).toBe(12);
    expect(config.providedCapacityAh).toBe(240);
    expect(config.capacityMarginPercent).toBe(20);
    expect(config.totalWeightKg).toBe(360); // 30 * 12
  });

  it("handles null weight", () => {
    const config = computeConfiguration(48, 2.0, 200, 200, null);
    expect(config.totalWeightKg).toBeNull();
  });
});

// --- calculateCapacityFitScore ---

describe("calculateCapacityFitScore", () => {
  it("scores 100 at 10-30% margin with single string", () => {
    // 220Ah provided for 200Ah required = 10% margin
    expect(calculateCapacityFitScore(200, 220, 1)).toBe(100);
    // 260Ah provided = 30% margin
    expect(calculateCapacityFitScore(200, 260, 1)).toBe(100);
  });

  it("scores lower at 0% margin", () => {
    expect(calculateCapacityFitScore(200, 200, 1)).toBe(0);
  });

  it("scores linearly between 0% and 10% margin", () => {
    const score = calculateCapacityFitScore(200, 210, 1); // 5% margin
    expect(score).toBe(50);
  });

  it("scores lower at very high margin (200%)", () => {
    const score = calculateCapacityFitScore(200, 600, 1); // 200% margin
    expect(score).toBe(0);
  });

  it("applies penalty for >4 parallel strings", () => {
    const withPenalty = calculateCapacityFitScore(200, 220, 5); // 5 strings
    const withoutPenalty = calculateCapacityFitScore(200, 220, 4); // 4 strings
    expect(withPenalty).toBeLessThan(withoutPenalty);
    expect(withoutPenalty - withPenalty).toBe(20); // PARALLEL_STRING_PENALTY
  });

  it("does not go below 0 with penalty", () => {
    // Low score that would go negative with penalty
    const score = calculateCapacityFitScore(200, 201, 5); // ~0.5% margin, very low + penalty
    expect(score).toBeGreaterThanOrEqual(0);
  });
});

// --- calculateDischargeRateScore ---

describe("calculateDischargeRateScore", () => {
  it("scores 100 when rate meets peak requirement", () => {
    // At 1.75V/cell, 60min: 95A. peakCurrent=90A, 1 string → 90A per string
    const score = calculateDischargeRateScore(RATES_WITH_DATA, 1.75, 60, 90, 1);
    expect(score).toBe(100);
  });

  it("scores proportionally when rate is below requirement", () => {
    // At 1.75V/cell, 60min: 95A. peakCurrent=190A, 1 string → 190A per string
    const score = calculateDischargeRateScore(RATES_WITH_DATA, 1.75, 60, 190, 1);
    expect(score).toBe(50); // 95/190 * 100
  });

  it("accounts for parallel strings in per-string requirement", () => {
    // peakCurrent=190A, 2 strings → 95A per string. Rate at 60min = 95A → 100
    const score = calculateDischargeRateScore(RATES_WITH_DATA, 1.75, 60, 190, 2);
    expect(score).toBe(100);
  });

  it("scores 30 for empty discharge rate map", () => {
    const score = calculateDischargeRateScore(EMPTY_RATES, 1.75, 60, 100, 1);
    expect(score).toBe(30);
  });

  it("scores 50 when no peakCurrentA provided", () => {
    const score = calculateDischargeRateScore(RATES_WITH_DATA, 1.75, 60, undefined, 1);
    expect(score).toBe(50);
  });

  it("interpolates between available durations", () => {
    // 45min is between 30min (160A) and 60min (95A)
    // Interpolated: 160 + (45-30)/(60-30) * (95-160) = 160 + 0.5 * (-65) = 127.5
    // peakCurrent=100, 1 string → required 100A, rate 127.5A → 100
    const score = calculateDischargeRateScore(RATES_WITH_DATA, 1.75, 45, 100, 1);
    expect(score).toBe(100);
  });

  it("scores 40 when data exists at different voltage but not target voltage", () => {
    // Has data at 1.75 but looking at 1.80 (which has data too in our fixture)
    const ratesOnlyAt175: DischargeRateMap = { "1.75": { "60": 95 } };
    const score = calculateDischargeRateScore(ratesOnlyAt175, 1.80, 60, 100, 1);
    // No data at 1.80, but has other data → NO_DISCHARGE_DATA_SCORE + 10 = 40
    expect(score).toBe(40);
  });
});

// --- calculateWeightEfficiencyScore ---

// EBATT-515 (plan P03, PRD §1.2): `selectBatteries` now passes SPECIFIC ENERGY
// (Wh/kg, `specificEnergyWhPerKg`) to this function instead of Ah/kg. The
// function is basis-agnostic min-max arithmetic, so no assertion below changed;
// the three titles that named Ah/kg are retitled so they stop describing a basis
// the engine no longer uses. The basis itself is pinned in
// weight-efficiency-wh-per-kg.test.ts.
describe("calculateWeightEfficiencyScore", () => {
  it("normalizes mid-range value", () => {
    const score = calculateWeightEfficiencyScore(5.0, [3.0, 5.0, 7.0]);
    expect(score).toBe(50);
  });

  it("scores 100 for best (highest) Wh/kg", () => {
    const score = calculateWeightEfficiencyScore(7.0, [3.0, 5.0, 7.0]);
    expect(score).toBe(100);
  });

  it("scores 0 for worst (lowest) Wh/kg", () => {
    const score = calculateWeightEfficiencyScore(3.0, [3.0, 5.0, 7.0]);
    expect(score).toBe(0);
  });

  it("scores 50 for null weight", () => {
    const score = calculateWeightEfficiencyScore(null, [3.0, 5.0, 7.0]);
    expect(score).toBe(50);
  });

  it("scores 100 when all candidates have same Wh/kg", () => {
    const score = calculateWeightEfficiencyScore(5.0, [5.0, 5.0, 5.0]);
    expect(score).toBe(100);
  });

  it("scores 100 when single candidate", () => {
    const score = calculateWeightEfficiencyScore(5.0, [5.0]);
    expect(score).toBe(100);
  });
});

// --- calculateDesignLifeScore: RETIRED ---

// ADR-0009 / EBATT-524 (plan P05) OVERTURNS the four cases that stood here
// (max 100, min 0, null 50, all-equal 100). They pinned the min-max design-life
// sub-score that EBATT-522 took out of the composite; EBATT-524 deleted it with
// `score.designLife` and `appliedWeights.designLife`. Design life is still
// disclosed in every candidate's reasoning (design-life-unranked.test.ts).
describe("design-life score retired (ADR-0009)", () => {
  it("should no longer export calculateDesignLifeScore", () => {
    expect(engine).not.toHaveProperty("calculateDesignLifeScore");
  });

  it("should define no designLife key on the score or the applied weights", () => {
    expect(Object.keys(scoreSchema.shape).sort()).toEqual([
      "capacityFit", "composite", "dischargeRateAdequacy", "weightEfficiency",
    ]);
    expect(Object.keys(appliedWeightsSchema.shape).sort()).toEqual([
      "capacityFit", "dischargeRate", "source", "weightEfficiency",
    ]);
  });
});

// --- selectBatteries integration ---

describe("selectBatteries", () => {
  const mockDb = {} as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty when no compatible voltages", async () => {
    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 7, // no batteries at 7V divisions
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });
    expect(result.recommendation).toBeNull();
    expect(result.alternatives).toHaveLength(0);
    expect(mockGetBatteries).not.toHaveBeenCalled();
  });

  it("returns empty when no batteries match chemistry+voltage", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 100, total: 0, total_pages: 0 },
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VLA", // 0 VLA batteries in catalog
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });
    expect(result.recommendation).toBeNull();
    expect(result.metadata.candidatesEvaluated).toBe(0);
  });

  it("returns ranked results with recommendation and alternatives", async () => {
    const bat1 = makeBattery({ id: 1, model_name: "EV2-200", nominal_capacity_ah: 200, weight_kg: 15, design_life_years: 12 });
    const bat2 = makeBattery({ id: 2, model_name: "EV2-250", nominal_capacity_ah: 250, weight_kg: 18, design_life_years: 15 });
    const bat3 = makeBattery({ id: 3, model_name: "EV2-100", nominal_capacity_ah: 100, weight_kg: 8, design_life_years: 10 });

    mockGetBatteries.mockResolvedValue({
      batteries: [bat1, bat2, bat3],
      pagination: { page: 1, limit: 100, total: 3, total_pages: 1 },
    });

    mockGetBatteryById
      .mockResolvedValueOnce({ battery: bat1, discharge_rates: RATES_WITH_DATA })
      .mockResolvedValueOnce({ battery: bat2, discharge_rates: RATES_WITH_DATA })
      .mockResolvedValueOnce({ battery: bat3, discharge_rates: RATES_WITH_DATA });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 3,
    });

    expect(result.recommendation).not.toBeNull();
    expect(result.recommendation!.battery.model_name).toBeDefined();
    expect(result.recommendation!.score.composite).toBeGreaterThan(0);
    expect(result.alternatives.length).toBeLessThanOrEqual(2);
    expect(result.metadata.candidatesFiltered).toBe(3);
    expect(result.metadata.voltageConfigurationsConsidered).toContain(2.0);

    // Verify sorted descending by composite
    const allScores = [
      result.recommendation!.score.composite,
      ...result.alternatives.map((a) => a.score.composite),
    ];
    for (let i = 0; i < allScores.length - 1; i++) {
      expect(allScores[i]).toBeGreaterThanOrEqual(allScores[i + 1]);
    }
  });

  it("returns single match as recommendation with empty alternatives", async () => {
    const bat = makeBattery({ id: 1, nominal_capacity_ah: 220 });
    mockGetBatteries.mockResolvedValue({
      batteries: [bat],
      pagination: { page: 1, limit: 100, total: 1, total_pages: 1 },
    });
    mockGetBatteryById.mockResolvedValue({
      battery: bat,
      discharge_rates: RATES_WITH_DATA,
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(result.recommendation).not.toBeNull();
    expect(result.alternatives).toHaveLength(0);
  });

  it("uses deterministic tiebreak by model name", async () => {
    // Two batteries with identical specs, different names
    const batA = makeBattery({ id: 1, model_name: "Alpha-200", nominal_capacity_ah: 220, weight_kg: 15, design_life_years: 12 });
    const batZ = makeBattery({ id: 2, model_name: "Zulu-200", nominal_capacity_ah: 220, weight_kg: 15, design_life_years: 12 });

    mockGetBatteries.mockResolvedValue({
      batteries: [batZ, batA], // given in reverse order
      pagination: { page: 1, limit: 100, total: 2, total_pages: 1 },
    });

    mockGetBatteryById
      .mockResolvedValueOnce({ battery: batZ, discharge_rates: RATES_WITH_DATA })
      .mockResolvedValueOnce({ battery: batA, discharge_rates: RATES_WITH_DATA });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    // With identical scores, Alpha should come before Zulu (alphabetical)
    expect(result.recommendation!.battery.model_name).toBe("Alpha-200");
    expect(result.alternatives[0].battery.model_name).toBe("Zulu-200");
  });

  it("admits every catalogue voltage inside the ADR-0008 window at 110V", async () => {
    const bat2v = makeBattery({ id: 1, model_name: "EV2-200", nominal_voltage: 2.0, nominal_capacity_ah: 200 });
    const bat6v = makeBattery({ id: 2, model_name: "EV6-200", nominal_voltage: 6.0, nominal_capacity_ah: 200 });
    const bat12v = makeBattery({ id: 3, model_name: "EV12-200", nominal_voltage: 12.0, nominal_capacity_ah: 200 });

    mockGetBatteries.mockResolvedValue({
      batteries: [bat2v, bat6v, bat12v],
      pagination: { page: 1, limit: 100, total: 3, total_pages: 1 },
    });

    // OVERTURNS the pre-EBATT-500 assertion `candidatesFiltered === 1` and its
    // comment "For 110V, only 2.0V divides evenly (55 cells)". ADR-0008 makes
    // compatibility a +/-5% window on the realised series voltage, so all three
    // rows survive: 55 x 2 = 110 V (0.00%), 18 x 6 = 108 V (1.82%) and
    // 9 x 12 = 108 V (1.82%). 110/6 = 18.33 and 110/12 = 9.17 are real gaps
    // between a nominal LABEL and a realisable string, not float artifacts.
    //
    // WHICH battery wins the ranked slot is deliberately NOT asserted: that is a
    // scoring outcome, and pinning it here would manufacture a failure for the
    // later items that legitimately move scoring.
    mockGetBatteryById.mockResolvedValue({
      battery: bat2v,
      discharge_rates: RATES_WITH_DATA,
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 110,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(result.metadata.candidatesFiltered).toBe(3); // 2.0V, 6.0V and 12.0V all fit
  });

  it("includes reasoning strings in results", async () => {
    const bat = makeBattery({ id: 1, nominal_capacity_ah: 250, weight_kg: 18, design_life_years: 15 });
    mockGetBatteries.mockResolvedValue({
      batteries: [bat],
      pagination: { page: 1, limit: 100, total: 1, total_pages: 1 },
    });
    mockGetBatteryById.mockResolvedValue({
      battery: bat,
      discharge_rates: RATES_WITH_DATA,
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      peakCurrentA: 80,
      // EBATT-956 Sprint 2: the peak is checked at peakDurationMinutes (default
      // 1 min). RATES_WITH_DATA publishes a 60-minute row, so state it.
      peakDurationMinutes: 60,
      // EBATT-443: stated explicitly. RATES_WITH_DATA publishes only a "1.75"
      // column, and the discharge-margin reasoning string asserted below needs a
      // published row at the selected end voltage. The VRLA default moved
      // 1.75 -> 1.85 (ADR-019 (a)); this case is about the reasoning strings,
      // not about which column the default picks.
      endVoltagePerCell: 1.75,
      maxResults: 5,
    });

    expect(result.recommendation!.reasoning.length).toBeGreaterThan(0);
    expect(result.recommendation!.reasoning[0]).toContain("margin");
  });

  it("respects maxResults parameter", async () => {
    const batteries = Array.from({ length: 8 }, (_, i) =>
      makeBattery({
        id: i + 1,
        model_name: `EV2-${200 + i * 10}`,
        nominal_capacity_ah: 200 + i * 10,
      }),
    );

    mockGetBatteries.mockResolvedValue({
      batteries,
      pagination: { page: 1, limit: 100, total: 8, total_pages: 1 },
    });

    batteries.forEach((bat) => {
      mockGetBatteryById.mockResolvedValueOnce({
        battery: bat,
        discharge_rates: RATES_WITH_DATA,
      });
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 3,
    });

    // recommendation + alternatives should total maxResults
    const totalResults = (result.recommendation ? 1 : 0) + result.alternatives.length;
    expect(totalResults).toBeLessThanOrEqual(3);
  });

  it("queries with ascending sort and max_capacity upper bound (BUG-FIX-13)", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 100, total: 0, total_pages: 0 },
    });

    await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 60,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(mockGetBatteries).toHaveBeenCalledWith(mockDb, EBATT_VISIBILITY, expect.objectContaining({
      sort: "nominal_capacity_ah",
      order: "asc",
      min_capacity: 6 / 1.056, // 60 / MAX_PARALLEL_STRINGS_HEURISTIC(10), widened by MAX_REFERENCE_BASIS_FACTOR (EBATT-804)
      max_capacity: 300, // 60 * 5
    }));
  });

  it("prefers closest-fit batteries over oversized ones (BUG-FIX-13)", async () => {
    // Simulate the original bug: >30 oversized batteries crowd out close-fit ones
    // With descending sort + cap at 30, the close-fit batteries would be dropped
    const closeFitBatteries = [
      makeBattery({ id: 101, model_name: "MR2-70", nominal_capacity_ah: 70, weight_kg: 5, design_life_years: 12 }),
      makeBattery({ id: 102, model_name: "MR2-80", nominal_capacity_ah: 80, weight_kg: 6, design_life_years: 12 }),
      makeBattery({ id: 103, model_name: "MR2-100", nominal_capacity_ah: 100, weight_kg: 8, design_life_years: 12 }),
    ];
    // Generate 35 oversized batteries (would fill all 30 cap slots with desc sort).
    // EBATT-804: 240–274 Ah keeps them inside the 60 Ah request's [6, 300] window;
    // the double ignores min/max, but the engine's converted re-filter does not,
    // and rows above 300 Ah would never reach the 30-cap in production.
    const oversizedBatteries = Array.from({ length: 35 }, (_, i) =>
      makeBattery({
        id: i + 1,
        model_name: `MR2-${240 + i}`,
        nominal_capacity_ah: 240 + i,
        weight_kg: 30 + i * 2,
        design_life_years: 12,
      }),
    );
    // With ascending sort, close-fit batteries come first
    const allBatteries = [...closeFitBatteries, ...oversizedBatteries];

    mockGetBatteries.mockResolvedValue({
      batteries: allBatteries,
      pagination: { page: 1, limit: 100, total: allBatteries.length, total_pages: 1 },
    });

    // Mock getBatteryById for all capped candidates (up to 30)
    for (const bat of allBatteries.slice(0, 30)) {
      mockGetBatteryById.mockResolvedValueOnce({
        battery: bat,
        discharge_rates: RATES_WITH_DATA,
      });
    }

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 60,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(result.recommendation).not.toBeNull();
    // Close-fit batteries (70-100 Ah) should be in results, not only 400+ Ah
    const topCapacity = result.recommendation!.battery.nominal_capacity_ah;
    expect(topCapacity).toBeLessThanOrEqual(100);
    expect(result.recommendation!.configuration.capacityMarginPercent).toBeLessThan(200);
  });

  it("includes 12V monoblocs for compatible system voltages (BUG-FIX-13)", async () => {
    const bat2v = makeBattery({ id: 1, model_name: "EV2-80", nominal_voltage: 2.0, nominal_capacity_ah: 80 });
    const bat12v = makeBattery({ id: 2, model_name: "ST-1280", nominal_voltage: 12.0, nominal_capacity_ah: 80 });

    mockGetBatteries.mockResolvedValue({
      batteries: [bat2v, bat12v],
      pagination: { page: 1, limit: 100, total: 2, total_pages: 1 },
    });

    mockGetBatteryById
      .mockResolvedValueOnce({ battery: bat2v, discharge_rates: RATES_WITH_DATA })
      .mockResolvedValueOnce({ battery: bat12v, discharge_rates: RATES_WITH_DATA });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 60,
      systemVoltage: 48, // 12V divides into 48V (4 units)
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    // Both 2V and 12V batteries should be in results
    const allBatteries = [
      result.recommendation!.battery,
      ...result.alternatives.map((a) => a.battery),
    ];
    const voltages = allBatteries.map((b) => b.nominal_voltage);
    expect(voltages).toContain(2.0);
    expect(voltages).toContain(12.0);
  });

  it("returns a ranked 12V monobloc at the 125V default (ADR-0008 window)", async () => {
    // Before EBATT-500, findCompatibleVoltages(125) was [] and this returned through
    // emptyResult with no explanation — at DEFAULTS.SYSTEM_VOLTAGE (step-executors.ts).
    const bat12v = makeBattery({
      id: 1,
      model_name: "EV12-200",
      nominal_voltage: 12.0,
      nominal_capacity_ah: 200,
    });
    mockGetBatteries.mockResolvedValue({
      batteries: [bat12v],
      pagination: { page: 1, limit: 100, total: 1, total_pages: 1 },
    });
    mockGetBatteryById.mockResolvedValue({
      battery: bat12v,
      discharge_rates: RATES_WITH_DATA,
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 125,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(result.metadata.voltageConfigurationsConsidered).toContain(12.0);
    expect(result.recommendation).not.toBeNull();
    // 10 x 12 = 120 V: the WINDOW's count reached Configuration. No peakCurrentA is
    // supplied, so the discharge verdict is "not-applicable" and the candidate cannot
    // be excluded; stringsInParallel is ceil(200/200) = 1, well under MAX_PRACTICAL_STRINGS.
    expect(result.recommendation!.configuration.cellsInSeries).toBe(10);
  });

  it("keeps LiFePO4 out at 24V — the window did not widen past 6.67%", async () => {
    // THE GUARD. 8 x 3.2 = 25.6 V is 6.67% off 24 V, outside the +/-5% window.
    // If this goes red, the tolerance was widened past the band's upper bound.
    // Deliberately catalogue-independent: compatibleVoltages is computed before the
    // D1 query and surfaces through emptyResult, so an empty catalogue still proves
    // the window's verdict.
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 100, total: 0, total_pages: 0 },
    });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 200,
      systemVoltage: 24,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      maxResults: 5,
    });

    expect(result.metadata.voltageConfigurationsConsidered).toEqual([2.0, 6.0, 12.0]);
    expect(result.metadata.voltageConfigurationsConsidered).not.toContain(3.2);
  });
});

// --- EBATT-BUGFIX-1194: catalogue paging and tie-break ---

describe("EBATT-BUGFIX-1194 — catalogue paging and tie-break", () => {
  const mockDb = {} as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** A getBatteries double that pages `rows` the way LIMIT/OFFSET SQL does. */
  function pageLike(rows: BatteryRow[]): void {
    mockGetBatteries.mockImplementation(
      async (_db: unknown, _t: string, q: { page: number; limit: number }) => ({
        batteries: rows.slice((q.page - 1) * q.limit, q.page * q.limit),
        pagination: {
          page: q.page,
          limit: q.limit,
          total: rows.length,
          total_pages: Math.ceil(rows.length / q.limit),
        },
      }),
    );
  }

  it("should rank catalogue rows that sit beyond position 100 of the capacity window", async () => {
    // 150 compatible 12 V rows, capacities 100..1590 Ah in id order. Only positions
    // 120..125 (1300..1350 Ah) carry rates, and they are also among the nearest to
    // 1325 Ah, so the separate nearest-30 cap does not decide this test. peakCurrentA
    // makes the adequacy gate exclude every row without a rate at 1.75 V/c / 60 min,
    // so the rated rows are the only ones that can be returned.
    const rows = Array.from({ length: 150 }, (_, k) =>
      makeBattery({ id: 1000 + k, model_name: `P-${k}`, nominal_capacity_ah: 100 + 10 * k, nominal_voltage: 12 }),
    );
    const withRates = new Set([1120, 1121, 1122, 1123, 1124, 1125]);
    pageLike(rows);
    mockGetBatteryById.mockImplementation(async (_db: unknown, _t: string, id: number) => ({
      battery: rows.find((r) => r.id === id),
      discharge_rates: withRates.has(id) ? RATES_WITH_DATA : EMPTY_RATES,
    }));

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      requiredCapacityAh: 1325,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
      endVoltagePerCell: 1.75,
      peakCurrentA: 50,
      peakDurationMinutes: 60,
      maxResults: 10,
    });

    const returned = [result.recommendation, ...result.alternatives]
      .filter((r) => r !== null)
      .map((r) => r!.battery.id);
    for (const id of withRates) expect(returned).toContain(id);
    expect(withRates.has(result.recommendation!.battery.id)).toBe(true);
    expect(mockGetBatteries).toHaveBeenCalledWith(
      mockDb, EBATT_VISIBILITY, expect.objectContaining({ page: 2, limit: 100 }),
    );
    // EBATT-804: the double ignores min_capacity, so the engine's converted
    // re-filter drops the four rows below the 132.5 Ah minimum (100–130 Ah).
    expect(result.metadata.candidatesEvaluated).toBe(146);
  });

  it("should log selection_catalogue_truncated once when the window exceeds the page ceiling", async () => {
    const rows = Array.from({ length: 2100 }, (_, k) =>
      makeBattery({ id: 5000 + k, nominal_capacity_ah: 100 + k, nominal_voltage: 12 }),
    );
    pageLike(rows);
    mockGetBatteryById.mockImplementation(async (_db: unknown, _t: string, id: number) => ({
      battery: rows.find((r) => r.id === id),
      discharge_rates: EMPTY_RATES,
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
        requiredCapacityAh: 1000,
        systemVoltage: 48,
        chemistry: "VRLA",
        dischargeTimeMinutes: 60,
        maxResults: 5,
      });

      expect(mockGetBatteries).toHaveBeenCalledTimes(20);
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(warn.mock.calls[0][0]));
      expect(logged.event).toBe("selection_catalogue_truncated");
      expect(logged.rowsRead).toBe(2000);
      expect(logged.maxPages).toBe(20);
      expect(result.metadata.candidatesEvaluated).toBe(2000);
    } finally {
      warn.mockRestore();
    }
  });

  it("should break capacity ties on b.id ASC in the SQL getBatteries emits, in either direction", async () => {
    const { getBatteries: realGetBatteries } = await vi.importActual<
      typeof import("@/lib/batteries/queries")
    >("@/lib/batteries/queries");
    const prepare = vi.fn().mockReturnValue({
      bind: () => ({ first: async () => ({ count: 3 }), all: async () => ({ results: [] }) }),
    });
    const db = { prepare } as any;
    const dataSql = (): string => {
      const sql = prepare.mock.calls
        .map((c) => String(c[0]))
        .filter((s) => s.includes("LIMIT ? OFFSET ?"))
        .pop();
      return (sql ?? "").replace(/\s+/g, " ");
    };
    const query = { chemistry: "VRLA" as const, page: 1, limit: 100, sort: "nominal_capacity_ah" as const };

    await realGetBatteries(db, EBATT_VISIBILITY, { ...query, order: "asc" });
    expect(dataSql()).toMatch(/ORDER BY b\.nominal_capacity_ah ASC, b\.id ASC LIMIT \? OFFSET \?/);

    await realGetBatteries(db, EBATT_VISIBILITY, { ...query, order: "desc" });
    expect(dataSql()).toMatch(/ORDER BY b\.nominal_capacity_ah DESC, b\.id ASC LIMIT \? OFFSET \?/);
  });
});
