/**
 * EBATT-804 — the selection engine compares VLA capacity and ampacity on the
 * IEEE 485 25 °C basis, while the served row keeps its printed 20 °C rating.
 * Covers the window edges, configuration, served fields, the disclosure line
 * (amendment 6) and the ampacity gate.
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

import { selectBatteries } from "@/lib/batteries/selection-engine";
import type { SelectionInput } from "@/lib/batteries/selection-schemas";

const mockDb = {} as never;

type Basis = NonNullable<BatteryRow["rating_basis"]>;

const BASIS_20: Basis = { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 20 };
const BASIS_25: Basis = { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 };

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "OPzS-168",
    product_range: "OPzS",
    chemistry: "VLA",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 168,
    weight_kg: 12,
    dimensions: { length_mm: 272, width_mm: 205, height_mm: 347 },
    design_life_years: 20,
    rating_basis: BASIS_20,
    ...overrides,
  };
}

/** The double returns every row regardless of min_capacity/max_capacity (it models a lax SQL read). */
function stubCatalogue(rows: BatteryRow[], ratesById: Record<number, DischargeRateMap> = {}): void {
  mockGetBatteries.mockResolvedValue({
    batteries: rows,
    pagination: { page: 1, limit: 100, total: rows.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(async (_db: unknown, _t: unknown, id: number) => {
    const battery = rows.find((b) => b.id === id);
    return battery ? { battery, discharge_rates: ratesById[id] ?? {} } : null;
  });
}

const INPUT: SelectionInput = {
  requiredCapacityAh: 170,
  systemVoltage: 48,
  chemistry: "VLA",
  dischargeTimeMinutes: 60,
  maxResults: 5,
};

function entries(result: Awaited<ReturnType<typeof selectBatteries>>) {
  return [...(result.recommendation ? [result.recommendation] : []), ...result.alternatives];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("EBATT-804 selection reference basis", () => {
  it("widens the SQL lower bound and re-filters the converted window", async () => {
    const rows = [
      // 20 °C, 96 Ah → 101.376 Ah on the 25 °C basis: raw is below the 100 Ah
      // minimum but the converted value is inside [100, 5000], so it is kept.
      makeBattery({ id: 1, nominal_capacity_ah: 96, rating_basis: BASIS_20 }),
      // 20 °C, 4900 Ah → 5174.4 Ah: raw is below the 5000 Ah ceiling but the
      // converted value is above it, so it is dropped.
      makeBattery({ id: 2, nominal_capacity_ah: 4900, rating_basis: BASIS_20 }),
      // 25 °C, 96 Ah: factor 1, below the minimum.
      makeBattery({ id: 3, nominal_capacity_ah: 96, rating_basis: BASIS_25 }),
      // Non-VLA at 20 °C: factor 1 by amendment 5, below the minimum.
      makeBattery({ id: 4, nominal_capacity_ah: 96, chemistry: "VRLA", rating_basis: BASIS_20 }),
    ];
    stubCatalogue(rows);

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      ...INPUT,
      requiredCapacityAh: 1000,
    });

    // The SQL window is widened by the largest factor; the converted re-filter
    // then keeps exactly row 1.
    expect(mockGetBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({ min_capacity: 100 / 1.056, max_capacity: 5000 }),
    );
    expect(result.metadata.candidatesEvaluated).toBe(1);
    expect(result.metadata.candidatesFiltered).toBe(1);
  });

  it("compares the 20 °C row at 177.408 Ah, serves 168 Ah, and discloses the conversion", async () => {
    // The 25 °C row is heavier, so the composite ordering is observable: the
    // conversion's own effect is the configuration (1 string vs 2) and the
    // served/disclosed fields asserted below.
    const row20 = makeBattery({ id: 11, weight_kg: 12, rating_basis: BASIS_20 });
    const row25 = makeBattery({
      id: 12,
      model_name: "OPzS-168-25C",
      weight_kg: 18,
      rating_basis: BASIS_25,
    });
    stubCatalogue([row20, row25]);

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, INPUT);

    expect(result.recommendation?.battery.id).toBe(11);
    expect(result.recommendation?.configuration.stringsInParallel).toBe(1);
    expect(result.recommendation?.configuration.providedCapacityAh).toBeCloseTo(177.408, 6);

    const alt = result.alternatives.find((a) => a.battery.id === 12);
    expect(alt).toBeDefined();
    expect(alt?.configuration.stringsInParallel).toBe(2);
    expect(alt?.configuration.providedCapacityAh).toBe(336);

    // The served rows keep the printed 20 °C rating and basis.
    expect(row20.nominal_capacity_ah).toBe(168);
    expect(result.recommendation?.battery.nominal_capacity_ah).toBe(168);
    expect(result.recommendation?.battery.rating_basis?.capacity_ref_temp_c).toBe(20);
    expect(alt?.battery.nominal_capacity_ah).toBe(168);

    // Amendment 6: the disclosure line appears exactly when the factor is not 1.
    const line =
      "Capacity compared on the IEEE 485 25 °C basis: rated 168 Ah at 20 °C × 1.056 (Table 1) = 177.4 Ah.";
    expect(result.recommendation?.reasoning).toContain(line);
    expect(alt?.reasoning.some((r) => r.includes("Capacity compared on the IEEE 485 25 °C basis"))).toBe(false);
  });

  it("scales ampacity to the 25 °C basis before the adequacy gate", async () => {
    // 100 A at 20 °C is 105.6 A on the 25 °C basis: 105 A peak on one string is
    // adequate only after conversion (raw 100 A would be excluded as inadequate).
    const row20 = makeBattery({ id: 21, rating_basis: BASIS_20 });
    stubCatalogue([row20], { 21: { "1.8": { "60": 100 } } });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      ...INPUT,
      endVoltagePerCell: 1.8,
      peakCurrentA: 105,
      peakDurationMinutes: 60,
    });

    const entry = entries(result).find((e) => e.battery.id === 21);
    expect(entry).toBeDefined();
    expect(entry?.score.dischargeRateAdequacy).toBe(100);
  });

  it("excludes the same ampacity at 25 °C, where no conversion raises it", async () => {
    // F2 negative control for the case above: the identical 100 A map at 25 °C (factor
    // 1) leaves 100 A against a 105 A peak on one string, so the row must be excluded.
    // Required capacity 168 Ah keeps the 25 °C row at one string (ceil(168/168) = 1),
    // isolating ampacity from the configuration count.
    const row25 = makeBattery({ id: 22, rating_basis: BASIS_25 });
    stubCatalogue([row25], { 22: { "1.8": { "60": 100 } } });

    const result = await selectBatteries(mockDb, EBATT_VISIBILITY, {
      ...INPUT,
      requiredCapacityAh: 168,
      endVoltagePerCell: 1.8,
      peakCurrentA: 105,
      peakDurationMinutes: 60,
    });

    expect(entries(result)).toHaveLength(0);
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].batteryId).toBe(22);
    expect(result.excluded[0].cause).toBe("discharge_below_required");
  });
});
