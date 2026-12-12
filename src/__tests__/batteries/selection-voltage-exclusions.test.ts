/**
 * EBATT-509 — `voltage_incompatible` exclusions become visible (ADR-0008
 * §Decision.1).
 *
 * Sprint 1 pins the contract: the cause vocabulary, the aggregate
 * `voltageExclusionSchema`, and the optional `selectionResultSchema.voltageExclusions`
 * field (spec §5 Sprint 1, tests 1-6). Those cases are schema-only.
 *
 * Sprint 2 drives `selectBatteries` on all three return paths (early return A,
 * early return B, main return) with the D1 query modules mocked (spec §5
 * Sprint 2, tests 1-11, plus a `round1` float guard). The hoisted `vi.mock`
 * calls do not touch the schema cases.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import {
  EXCLUSION_CAUSES,
  MAX_REPORTED_RANGES,
  VOLTAGE_INCOMPATIBLE,
  excludedCandidateSchema,
  selectionResultSchema,
  voltageExclusionSchema,
  type SelectionInput,
  type SelectionResult,
  type VoltageExclusion,
} from "@/lib/batteries/selection-schemas";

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

/** The 30 V VRLA headline case of spec §8.A: 3 x 12 V = 36 V, 20% off. */
function validEntry(): VoltageExclusion {
  return {
    cause: VOLTAGE_INCOMPATIBLE,
    batteryVoltage: 12,
    seriesCount: 3,
    realisedVoltage: 36,
    deviationPercent: 20,
    droppedCount: 2,
    ranges: ["EBATT-443 §8.A"],
    reason: "12 V units need 3 in series to reach 36 V, 20% above the 30 V system.",
  };
}

function baseResult(): SelectionResult {
  return {
    recommendation: null,
    alternatives: [],
    excluded: [],
    metadata: {
      criteriaUsed: {
        requiredCapacityAh: 100,
        systemVoltage: 30,
        chemistry: "VRLA",
        dischargeTimeMinutes: 60,
        maxResults: 5,
      },
      candidatesEvaluated: 0,
      candidatesFiltered: 0,
      processingTimeMs: 0,
      voltageConfigurationsConsidered: [],
    },
  };
}

describe("EBATT-509 Sprint 1 — voltage exclusion contract", () => {
  it("should append voltage_incompatible after the three prior causes, in order; EBATT-526 appends two design-life causes after it", () => {
    // EBATT-526 appends two design-life causes after voltage_incompatible (ADR-0009 §Decision.1)
    expect(EXCLUSION_CAUSES).toEqual([
      "parallel_strings_exceeded",
      "discharge_data_absent",
      "discharge_below_required",
      "voltage_incompatible",
      "design_life_data_absent",
      "design_life_below_required",
    ]);
    expect(EXCLUSION_CAUSES).toContain(VOLTAGE_INCOMPATIBLE);
  });

  it("should parse a well-formed voltage exclusion unchanged", () => {
    const entry = validEntry();
    expect(voltageExclusionSchema.safeParse(entry).success).toBe(true);
    expect(voltageExclusionSchema.parse(entry)).toEqual(entry);
  });

  it("should accept a zero-drop entry with no ranges (pre-query early return shape)", () => {
    const entry = { ...validEntry(), droppedCount: 0, ranges: [] };
    expect(voltageExclusionSchema.safeParse(entry).success).toBe(true);
  });

  it.each<[keyof VoltageExclusion, unknown]>([
    ["droppedCount", -1],
    ["seriesCount", 0],
    ["seriesCount", 1.5],
    ["batteryVoltage", 0],
    ["cause", "discharge_data_absent"],
  ])("should reject a voltage exclusion with %s = %s", (field, value) => {
    const entry = { ...validEntry(), [field]: value };
    expect(voltageExclusionSchema.safeParse(entry).success).toBe(false);
  });

  it("should parse a result carrying voltageExclusions and keep the key", () => {
    const parsed = selectionResultSchema.safeParse({
      ...baseResult(),
      voltageExclusions: [validEntry()],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.voltageExclusions).toHaveLength(1);
  });

  it("should parse a result without voltageExclusions (stored D1 rows predate it)", () => {
    const parsed = selectionResultSchema.safeParse(baseResult());
    expect(parsed.success).toBe(true);
    expect(parsed.data?.voltageExclusions).toBeUndefined();
  });

  it("should reject a result whose voltageExclusions entry has a non-voltage cause", () => {
    const bad = { ...validEntry(), cause: "discharge_below_required" };
    const parsed = selectionResultSchema.safeParse({ ...baseResult(), voltageExclusions: [bad] });
    expect(parsed.success).toBe(false);
  });

  describe("excludedCandidateSchema stays per-candidate", () => {
    const candidate = {
      batteryId: 1,
      manufacturer: "Acme",
      modelName: "X-100",
      cause: "discharge_data_absent",
      reason: "r",
    };

    it("should parse a complete per-candidate exclusion (positive control)", () => {
      expect(excludedCandidateSchema.safeParse(candidate).success).toBe(true);
    });

    it.each(["batteryId", "manufacturer", "modelName"] as const)(
      "should reject a per-candidate exclusion missing %s",
      (key) => {
        const { [key]: _omitted, ...rest } = candidate;
        expect(excludedCandidateSchema.safeParse(rest).success).toBe(false);
      },
    );
  });
});

// --- Sprint 2: the engine emits ---

/** The mocked query modules never touch the handle. */
const mockDb = {} as unknown as D1Database;

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "EV12-100",
    product_range: "EV Series",
    chemistry: "VRLA",
    nominal_voltage: 12.0,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 30,
    dimensions: { length_mm: 330, width_mm: 170, height_mm: 220 },
    design_life_years: 12,
    ...overrides,
  };
}

/** Same shape as `selection-engine.test.ts` RATES_WITH_DATA: ranks a 2 V 220 Ah row. */
const RATES_WITH_DATA: DischargeRateMap = {
  "1.75": { "5": 450, "10": 310, "15": 250, "30": 160, "60": 95, "120": 55, "180": 40, "360": 22 },
};

/** The 2 V row that `selection-engine.test.ts` ranks at 200 Ah / 60 min. */
const RANKED_2V_ID = 100;

function catalogue(rows: BatteryRow[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: rows,
    pagination: { page: 1, limit: 100, total: rows.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(async (_db: unknown, _t: unknown, id: number) => ({
    battery: rows.find((r) => r.id === id),
    discharge_rates: id === RANKED_2V_ID ? RATES_WITH_DATA : {},
  }));
}

function twelveVoltRows(ranges: Array<string | null>): BatteryRow[] {
  return ranges.map((range, i) =>
    makeBattery({ id: i + 1, model_name: `EV12-${i + 1}`, product_range: range }),
  );
}

function ranked2V(): BatteryRow {
  return makeBattery({
    id: RANKED_2V_ID,
    model_name: "EV2-220",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 220,
    weight_kg: 15,
  });
}

function input(systemVoltage: number, extra: Partial<SelectionInput> = {}): SelectionInput {
  return {
    requiredCapacityAh: 200,
    systemVoltage,
    chemistry: "VRLA",
    dischargeTimeMinutes: 60,
    maxResults: 5,
    ...extra,
  };
}

async function run(systemVoltage: number, extra: Partial<SelectionInput> = {}): Promise<SelectionResult> {
  return selectBatteries(mockDb, EBATT_VISIBILITY, input(systemVoltage, extra));
}

function only(result: SelectionResult): VoltageExclusion {
  expect(result.voltageExclusions).toHaveLength(1);
  return result.voltageExclusions![0];
}

describe("EBATT-509 Sprint 2 — selectBatteries emits voltageExclusions", () => {
  beforeEach(() => {
    mockGetBatteries.mockReset();
    mockGetBatteryById.mockReset();
    mockGetUserBatteries.mockReset();
    mockGetUserBatteries.mockResolvedValue([]);
  });

  it("should report 12 V as one entry at 30 V with the window arithmetic and exact count", async () => {
    catalogue(twelveVoltRows(["A", "A", "A"]));
    const entry = only(await run(30));

    expect(entry.cause).toBe(VOLTAGE_INCOMPATIBLE);
    expect(entry.batteryVoltage).toBe(12);
    expect(entry.seriesCount).toBe(3);
    expect(entry.realisedVoltage).toBeCloseTo(36);
    expect(entry.deviationPercent).toBeCloseTo(20);
    expect(entry.droppedCount).toBe(3);
  });

  it("should list each distinct dropped product_range once, in encounter order", async () => {
    catalogue(twelveVoltRows(["A", "B", "A"]));
    expect(only(await run(30)).ranges).toEqual(["A", "B"]);
  });

  it("should cap ranges at MAX_REPORTED_RANGES while droppedCount stays exact", async () => {
    const count = MAX_REPORTED_RANGES + 2;
    catalogue(twelveVoltRows(Array.from({ length: count }, (_, i) => `R${i}`)));
    const entry = only(await run(30));

    expect(entry.ranges).toHaveLength(MAX_REPORTED_RANGES);
    expect(entry.droppedCount).toBe(count);
  });

  it("should count rows with a null product_range but leave them out of ranges", async () => {
    catalogue(twelveVoltRows(["A", null]));
    const entry = only(await run(30));

    expect(entry.droppedCount).toBe(2);
    expect(entry.ranges).toEqual(["A"]);
  });

  it("should emit an empty array at 48 V, where every known voltage is compatible", async () => {
    catalogue([ranked2V()]);
    const result = await run(48);

    expect(result.recommendation).not.toBeNull();
    expect(result.voltageExclusions).toEqual([]);
    expect(result.excluded).toEqual([]);
  });

  it("should explain early return A at 7 V without querying or claiming catalogue facts", async () => {
    const result = await run(7);

    expect(mockGetBatteries).not.toHaveBeenCalled();
    expect(result.metadata.voltageConfigurationsConsidered).toEqual([]);
    expect(result.voltageExclusions).toHaveLength(4);
    for (const entry of result.voltageExclusions!) {
      expect(entry.droppedCount).toBe(0);
      expect(entry.ranges).toEqual([]);
      expect(entry.reason).not.toContain("excluded on voltage");
    }
  });

  it("should explain early return B: no recommendation, empty excluded, costly voltage entry", async () => {
    catalogue(twelveVoltRows(["A", "B"]));
    const result = await run(30);

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toEqual([]);
    expect(result.voltageExclusions!.length).toBeGreaterThan(0);
    expect(result.voltageExclusions![0].droppedCount).toBeGreaterThan(0);
  });

  it("should count user batteries dropped on voltage in the same voltage's entry", async () => {
    catalogue(twelveVoltRows(["A", "A"]));
    const userRow = makeBattery({ id: 900, product_range: "Mine" });
    mockGetUserBatteries.mockResolvedValue([
      { battery: userRow, rates: {}, source: "user", sourceId: "u-1", dimensionsEstimated: false },
    ]);
    const entry = only(await run(30, { userId: "user-1" }));

    expect(mockGetUserBatteries).toHaveBeenCalled();
    expect(entry.batteryVoltage).toBe(12);
    expect(entry.droppedCount).toBe(3);
    expect(entry.ranges).toEqual(["A", "Mine"]);
  });

  describe("main return path (a 2 V row ranks, two 12 V rows are dropped)", () => {
    beforeEach(() => {
      catalogue([ranked2V(), ...twelveVoltRows(["A", "B"])]);
    });

    it("should keep voltage-dropped rows out of excluded", async () => {
      const result = await run(30);
      const droppedIds = [1, 2];

      for (const entry of result.excluded) {
        expect(droppedIds).not.toContain(entry.batteryId);
      }
    });

    it("should carry voltageExclusions alongside a recommendation", async () => {
      const result = await run(30);

      expect(result.recommendation).not.toBeNull();
      expect(result.recommendation!.battery.id).toBe(RANKED_2V_ID);
      expect(only(result).droppedCount).toBe(2);
    });
  });

  it("should name the battery voltage, series count and realised voltage in every reason", async () => {
    catalogue(twelveVoltRows(["A", "A", "A"]));
    const costly = await run(30);
    const pre = await run(7);
    const entries = [...costly.voltageExclusions!, ...pre.voltageExclusions!];

    expect(entries.length).toBe(5);
    for (const e of entries) {
      expect(e.reason).toContain(`${e.batteryVoltage} V`);
      expect(e.reason).toContain(`${e.seriesCount} in series`);
      expect(e.reason).toContain(`${Math.round(e.realisedVoltage * 10) / 10} V`);
    }
    const headline = costly.voltageExclusions![0].reason;
    expect(headline).toContain("36 V");
    expect(headline).toContain("±5%");
    expect(headline).toContain("3 candidates (A) were excluded on voltage.");
  });

  it("should round the realised voltage in prose (3 x 3.2 V is 9.600000000000001 in IEEE-754)", async () => {
    const result = await run(8.5);
    const lfp = result.voltageExclusions!.find((e) => e.batteryVoltage === 3.2);

    expect(result.voltageExclusions).toHaveLength(4);
    expect(lfp?.seriesCount).toBe(3);
    expect(lfp?.reason).toContain("9.6 V");
    expect(lfp?.reason).not.toContain("9.600000000000001");
  });
});
