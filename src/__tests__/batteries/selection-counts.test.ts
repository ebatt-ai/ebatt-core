/**
 * EBATT-956 Sprint 3 — the four recommendation counts on every return path.
 * Spec §5 (old Sprint 2) test cases 1–4: `qualified + excluded = checked` and
 * `checked <= inRange`; both early returns are `filtered, 0, 0, 0`; the
 * 30-candidate cap and a design-life exclusion keep the identity.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import type { DesignLifeRequirement } from "@/lib/batteries/design-life-schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

vi.mock("@/lib/batteries/user-battery-bridge", () => ({
  getUserBatteriesForSelection: vi.fn().mockResolvedValue([]),
}));

import { selectBatteries } from "@/lib/batteries/selection-engine";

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
type SelectOpts = Parameters<typeof selectBatteries>[3];

async function select(overrides: SelectOverrides = {}, opts?: SelectOpts) {
  return selectBatteries(mockDb, EBATT_VISIBILITY, {
    // 319 Ah against a 300 Ah 2 V row → 2 parallel strings.
    requiredCapacityAh: 319,
    systemVoltage: 24,
    chemistry: "VRLA",
    dischargeTimeMinutes: 480,
    endVoltagePerCell: END_VPC,
    maxResults: 10,
    ...overrides,
  }, opts);
}

/** The counts every return path must carry. */
function counts(result: Awaited<ReturnType<typeof selectBatteries>>) {
  return {
    inRange: result.metadata.candidatesInRange,
    checked: result.metadata.candidatesChecked,
    qualified: result.metadata.candidatesQualified,
    excluded: result.metadata.candidatesExcluded,
  };
}

const mockDb = {} as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("1 — the main path counts what it checked and split", () => {
  it("returns inRange 5, checked 3, qualified 2, excluded 1", async () => {
    stubCatalogue([
      { battery: makeBattery({ id: 1, model_name: "PASS-A" }), rates: rates({ "1": 80, "480": 40 }) },
      { battery: makeBattery({ id: 2, model_name: "PASS-B" }), rates: rates({ "1": 90, "480": 50 }) },
      { battery: makeBattery({ id: 3, model_name: "FAIL" }), rates: rates({ "1": 20, "480": 71.6 }) },
      { battery: makeBattery({ id: 4, model_name: "NODATA" }), rates: rates({ "5": 968, "480": 78.1 }) },
      { battery: makeBattery({ id: 5, model_name: "UNREAD" }), rates: rates({ "1": 80, "480": 40 }) },
    ]);
    // Two ids resolve to null: a row whose rate read fails is not "checked".
    mockGetBatteryById.mockImplementation(async (_db: unknown, _tenant: string, id: number) => {
      if (id === 4 || id === 5) return null;
      const pass = id === 1 || id === 2;
      return {
        battery: makeBattery({ id, model_name: pass ? `PASS-${id}` : "FAIL" }),
        discharge_rates: pass ? rates({ "1": 80, "480": 40 }) : rates({ "1": 20, "480": 71.6 }),
      };
    });

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });

    expect(counts(result)).toEqual({ inRange: 5, checked: 3, qualified: 2, excluded: 1 });
    expect(result.excluded).toHaveLength(1);
  });
});

describe("2 — both early returns carry filtered, 0, 0, 0", () => {
  it("no compatible voltages", async () => {
    const result = await select({ systemVoltage: 7 });

    expect(counts(result)).toEqual({ inRange: 0, checked: 0, qualified: 0, excluded: 0 });
    expect(mockGetBatteries).not.toHaveBeenCalled();
  });

  it("no voltage-compatible rows", async () => {
    stubCatalogue([
      { battery: makeBattery({ id: 1, model_name: "8V", nominal_voltage: 8 }), rates: rates({ "1": 80 }) },
    ]);

    const result = await select({ systemVoltage: 24 });

    expect(counts(result)).toEqual({ inRange: 0, checked: 0, qualified: 0, excluded: 0 });
  });
});

describe("3 — the 30-candidate cap keeps the identity", () => {
  it("checks exactly 30 of 35 in-range rows", async () => {
    const entries = Array.from({ length: 35 }, (_, i) => ({
      battery: makeBattery({ id: i + 1, model_name: `M-${String(i + 1).padStart(2, "0")}` }),
      rates: rates({ "1": 80, "480": 40 }),
    }));
    stubCatalogue(entries);

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A });
    const c = counts(result);

    expect(c.inRange).toBe(35);
    expect(c.checked).toBe(30);
    expect(c.qualified).toBe(30);
    expect(c.excluded).toBe(0);
    expect((c.qualified ?? 0) + (c.excluded ?? 0)).toBe(c.checked);
  });
});

describe("4 — a design-life exclusion moves a candidate but keeps the identity", () => {
  it("splits one qualified and one excluded", async () => {
    stubCatalogue([
      { battery: makeBattery({ id: 1, model_name: "LONG-LIFE", design_life_years: 25 }), rates: rates({ "1": 80, "480": 40 }) },
      { battery: makeBattery({ id: 2, model_name: "SHORT-LIFE", design_life_years: 12 }), rates: rates({ "1": 80, "480": 40 }) },
    ]);
    const requirement: DesignLifeRequirement = { minimumYears: 20, provenance: "user_confirmed_hard" };

    const result = await select({ peakCurrentA: PEAK_A, continuousCurrentA: CONTINUOUS_A }, {
      designLifeRequirement: requirement,
    });
    const c = counts(result);

    expect(c).toEqual({ inRange: 2, checked: 2, qualified: 1, excluded: 1 });
    expect(result.excluded[0].cause).toBe("design_life_below_required");
    expect((c.qualified ?? 0) + (c.excluded ?? 0)).toBe(c.checked);
  });
});
