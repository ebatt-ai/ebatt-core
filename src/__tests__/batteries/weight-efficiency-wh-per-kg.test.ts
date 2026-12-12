/**
 * EBATT-515 Sprint 2 — `weightEfficiency` ranks specific energy (Wh/kg), not Ah/kg.
 * Rows come from the §8.A seed fixture, so vitest and the live probe assert ONE fixture.
 * Lives beside `selection-engine.test.ts` because that file is already 757 lines.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow } from "@/lib/batteries/schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

import { selectBatteries, specificEnergyWhPerKg, calculateWeightEfficiencyScore } from "@/lib/batteries/selection-engine";
import { UNKNOWN_DATA_SCORE, scoreSchema, type SelectionInput } from "@/lib/batteries/selection-schemas";
import { FIXTURE, FIXTURE_ROWS } from "../../../scripts/seed-ebatt-515-wh-per-kg-e2e";

type FixtureRow = (typeof FIXTURE_ROWS)[number];
type Result = Awaited<ReturnType<typeof selectBatteries>>;

function toRow(r: FixtureRow): BatteryRow {
  return {
    id: r.id, manufacturer: FIXTURE.manufacturerName, model_name: r.modelName,
    product_range: FIXTURE.productRange, chemistry: "VLA", nominal_voltage: r.nominalVoltage,
    cell_count: r.cellCount, nominal_capacity_ah: r.capacityAh, weight_kg: r.weightKg,
    dimensions: { length_mm: 272, width_mm: 205, height_mm: 347 }, design_life_years: 20,
  };
}

const ROWS = FIXTURE_ROWS.map(toRow);
const { cellEqual, blockEqual, cellLow, blockHigh } = FIXTURE;
const NULL_WEIGHT: BatteryRow = {
  // EBATT-804: 20 Ah sits inside the 8 Ah request's [0.8, 40] window, so the
  // engine's converted re-filter keeps it; 250 Ah was never reachable there.
  ...toRow(cellEqual), id: 5150005, model_name: "EBATT515-CELL-2V-NULLKG", nominal_capacity_ah: 20, weight_kg: null,
};

/** Wire the query mocks; `getBatteryById` resolves by id, not by call order. */
function stubCatalogue(rows: BatteryRow[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: rows,
    pagination: { page: 1, limit: 100, total: rows.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(async (_db: unknown, _tenant: string, id: number) => {
    const battery = rows.find((b) => b.id === id);
    return battery ? { battery, discharge_rates: {} } : null;
  });
}

async function run(rows: BatteryRow[], systemVoltage = 48): Promise<Result> {
  stubCatalogue(rows);
  const input: SelectionInput = { ...FIXTURE.request, systemVoltage };
  return selectBatteries({} as never, EBATT_VISIBILITY, input);
}

function entries(result: Result): Result["alternatives"] {
  return [...(result.recommendation ? [result.recommendation] : []), ...result.alternatives];
}

function entryOf(result: Result, modelName: string): Result["alternatives"][number] {
  const entry = entries(result).find((e) => e.battery.model_name === modelName);
  if (!entry) throw new Error(`${modelName} not ranked`);
  return entry;
}

const weightOf = (result: Result, modelName: string): number =>
  entryOf(result, modelName).score.weightEfficiency;

/** Case 9: every ranked score satisfies the 0–100 bounds of `scoreSchema`. */
function assertScoresValid(result: Result): void {
  for (const e of entries(result)) expect(() => scoreSchema.parse(e.score)).not.toThrow();
}

function expectFixtureScores(result: Result): void {
  expect(weightOf(result, cellEqual.modelName)).toBe(50);
  expect(weightOf(result, blockEqual.modelName)).toBe(50);
  expect(weightOf(result, cellLow.modelName)).toBe(0);
  expect(weightOf(result, blockHigh.modelName)).toBe(100);
}

beforeEach(() => vi.clearAllMocks());

describe("specificEnergyWhPerKg", () => {
  it("returns Ah × V / kg for each fixture row", () => {
    expect(ROWS.map(specificEnergyWhPerKg)).toEqual([25, 25, 20, 30]);
  });

  it.each([null, 0, -1])("returns null when weight_kg is %s", (weight_kg) => {
    expect(specificEnergyWhPerKg({ ...toRow(cellEqual), weight_kg })).toBeNull();
  });
});

describe("selectBatteries weightEfficiency basis (EBATT-515)", () => {
  it("scores a 12 V block and a 2 V cell of equal Wh/kg equally (PRD acceptance #3)", async () => {
    const result = await run(ROWS);
    expectFixtureScores(result);
    // A higher-Wh/kg 12 V block outranks a higher-Ah/kg 2 V cell.
    expect(weightOf(result, blockEqual.modelName)).toBeGreaterThan(weightOf(result, cellLow.modelName));
    assertScoresValid(result);
  });

  it("OVERTURNS the pre-EBATT-515 Ah/kg basis: Ah/kg scores the equal-Wh/kg pair 100 vs 0", () => {
    // PRD §1.2 / EBATT-515: this is what the engine computed before the fix, on the same fixture.
    const ahPerKg = FIXTURE_ROWS.map((r) => r.capacityAh / r.weightKg);
    expect(calculateWeightEfficiencyScore(ahPerKg[0], ahPerKg)).toBe(100);
    expect(calculateWeightEfficiencyScore(ahPerKg[1], ahPerKg)).toBe(0);
  });

  it.each([
    { voltage: 2, pairs: [[1000, 70], [1200, 75], [2000, 100]], expected: [0, 30, 100] },
    { voltage: 12, pairs: [[100, 30], [120, 37], [200, 61], [250, 74]], expected: [66.67, 0, 26.23, 100] },
  ])("leaves single-voltage ($voltage V) sets unchanged versus Ah/kg", ({ voltage, pairs, expected }) => {
    const rows = pairs.map(([ah, kg]) => ({ nominal_capacity_ah: ah, nominal_voltage: voltage, weight_kg: kg }));
    const wh = rows.map(specificEnergyWhPerKg);
    const ah = rows.map((r) => r.nominal_capacity_ah / r.weight_kg);
    const whScores = wh.map((v) => calculateWeightEfficiencyScore(v, wh));
    const ahScores = ah.map((v) => calculateWeightEfficiencyScore(v, ah));
    expect(whScores).toEqual(ahScores);
    expect(whScores).toEqual(expected);
  });

  it("scores per unit, not per configuration: 110 V keeps each score while the series count changes", async () => {
    const at48 = await run(ROWS, 48);
    const at110 = await run(ROWS, 110);
    for (const r of FIXTURE_ROWS) expect(weightOf(at110, r.modelName)).toBe(weightOf(at48, r.modelName));
    expect(entryOf(at48, cellEqual.modelName).configuration.cellsInSeries).toBe(24);
    expect(entryOf(at110, cellEqual.modelName).configuration.cellsInSeries).toBe(55);
    expect(entryOf(at48, blockEqual.modelName).configuration.cellsInSeries).toBe(4);
    expect(entryOf(at110, blockEqual.modelName).configuration.cellsInSeries).toBe(9);
    assertScoresValid(at48);
    assertScoresValid(at110);
  });

  it("scores unknown weight as UNKNOWN_DATA_SCORE without shifting the fixture's range", async () => {
    const result = await run([...ROWS, NULL_WEIGHT]);
    expect(weightOf(result, NULL_WEIGHT.model_name)).toBe(UNKNOWN_DATA_SCORE);
    expectFixtureScores(result);
    assertScoresValid(result);
  });
});
