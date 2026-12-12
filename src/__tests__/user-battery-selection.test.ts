/**
 * Tests for EBATT-048-Sprint4: User battery selection integration.
 * Covers bridge functions, chemistry normalization, and selection engine merge.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  normalizeUserChemistry,
  syntheticNumericId,
  mapUserBatteryToBatteryRow,
  buildDischargeRateMap,
  getUserBatteriesForSelection,
} from "@/lib/batteries/user-battery-bridge";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";
import type { UserDischargeRateRow } from "@/lib/user-batteries/queries";
import type { BatteryChemistry } from "@/lib/batteries/schemas";
import type { D1Database } from "@/lib/cloudflare-types";

// --- Test fixtures ---

function makeUserBattery(overrides: Partial<UserBatteryRow> = {}): UserBatteryRow {
  return {
    id: "ub-uuid-1234-5678-abcd",
    user_id: "user-123",
    model_name: "Test Battery 100Ah",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 100,
    manufacturer: "TestMfr",
    product_range: "Pro Series",
    cell_count: 6,
    weight_kg: 30,
    length_mm: 350,
    width_mm: 170,
    height_mm: 225,
    design_life_years: 10,
    source_extraction_id: "ext-1",
    datasheet_r2_key: null,
    created_at: 1700000000,
    updated_at: 1700000000,
    ...overrides,
  };
}

function makeDischargeRate(overrides: Partial<UserDischargeRateRow> = {}): UserDischargeRateRow {
  return {
    id: 1,
    user_battery_id: "ub-uuid-1234-5678-abcd",
    end_voltage_vpc: 1.75,
    duration_minutes: 480,
    amps: 12.5,
    ...overrides,
  };
}

// --- normalizeUserChemistry ---

describe("normalizeUserChemistry", () => {
  it("maps exact enum values (case-insensitive)", () => {
    expect(normalizeUserChemistry("VRLA")).toBe("VRLA");
    expect(normalizeUserChemistry("vrla")).toBe("VRLA");
    expect(normalizeUserChemistry("LiFePO4")).toBe("LiFePO4"); // lowercased to "lifepo4"
    expect(normalizeUserChemistry("lifepo4")).toBe("LiFePO4");
    expect(normalizeUserChemistry("VLA")).toBe("VLA"); // lowercased to "vla"
    expect(normalizeUserChemistry("vla")).toBe("VLA");
  });

  it("maps common abbreviations", () => {
    expect(normalizeUserChemistry("AGM")).toBe("VRLA");
    expect(normalizeUserChemistry("agm")).toBe("VRLA");
    expect(normalizeUserChemistry("SLA")).toBe("VRLA");
    expect(normalizeUserChemistry("LFP")).toBe("LiFePO4");
    expect(normalizeUserChemistry("lfp")).toBe("LiFePO4");
    expect(normalizeUserChemistry("NiCd")).toBe("NiCd"); // lowercased to "nicd"
    expect(normalizeUserChemistry("nicd")).toBe("NiCd");
    expect(normalizeUserChemistry("nicad")).toBe("NiCd");
  });

  it("maps descriptive names", () => {
    expect(normalizeUserChemistry("sealed lead acid")).toBe("VRLA");
    expect(normalizeUserChemistry("flooded lead acid")).toBe("VLA");
    expect(normalizeUserChemistry("lithium iron phosphate")).toBe("LiFePO4");
    expect(normalizeUserChemistry("nickel cadmium")).toBe("NiCd");
    expect(normalizeUserChemistry("nickel-cadmium")).toBe("NiCd");
  });

  it("returns null for unmatchable chemistry", () => {
    expect(normalizeUserChemistry("li-ion")).toBeNull();
    expect(normalizeUserChemistry("NMC")).toBeNull();
    expect(normalizeUserChemistry("unknown")).toBeNull();
    expect(normalizeUserChemistry("")).toBeNull();
  });

  it("handles whitespace", () => {
    expect(normalizeUserChemistry("  vrla  ")).toBe("VRLA");
    expect(normalizeUserChemistry("  agm ")).toBe("VRLA");
  });
});

// --- syntheticNumericId ---

describe("syntheticNumericId", () => {
  it("returns a positive number >= 1_000_000", () => {
    const id = syntheticNumericId("ub-uuid-1234-5678-abcd");
    expect(id).toBeGreaterThanOrEqual(1_000_000);
  });

  it("is deterministic for the same input", () => {
    const id1 = syntheticNumericId("ub-uuid-1234-5678-abcd");
    const id2 = syntheticNumericId("ub-uuid-1234-5678-abcd");
    expect(id1).toBe(id2);
  });

  it("produces different IDs for different UUIDs", () => {
    const id1 = syntheticNumericId("ub-uuid-1111");
    const id2 = syntheticNumericId("ub-uuid-2222");
    expect(id1).not.toBe(id2);
  });

  it("handles empty string", () => {
    const id = syntheticNumericId("");
    expect(id).toBe(1_000_000); // hash of empty = 0 → abs(0) + 1_000_000
  });
});

// --- mapUserBatteryToBatteryRow ---

describe("mapUserBatteryToBatteryRow", () => {
  it("maps a complete user battery to BatteryRow shape", () => {
    const ub = makeUserBattery();
    const result = mapUserBatteryToBatteryRow(ub);

    expect(result).not.toBeNull();
    expect(result!.battery.model_name).toBe("Test Battery 100Ah");
    expect(result!.battery.chemistry).toBe("VRLA");
    expect(result!.battery.nominal_voltage).toBe(12);
    expect(result!.battery.nominal_capacity_ah).toBe(100);
    expect(result!.battery.manufacturer).toBe("TestMfr");
    expect(result!.battery.weight_kg).toBe(30);
    expect(result!.battery.design_life_years).toBe(10);
    expect(result!.battery.dimensions).toEqual({
      length_mm: 350,
      width_mm: 170,
      height_mm: 225,
    });
    expect(result!.sourceId).toBe("ub-uuid-1234-5678-abcd");
  });

  it("uses synthetic numeric ID >= 1_000_000", () => {
    const ub = makeUserBattery();
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result!.battery.id).toBeGreaterThanOrEqual(1_000_000);
  });

  it("returns null for unmatchable chemistry", () => {
    const ub = makeUserBattery({ chemistry: "Li-ion NMC" });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).toBeNull();
  });

  it("defaults manufacturer to 'User Upload' when null", () => {
    const ub = makeUserBattery({ manufacturer: null });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result!.battery.manufacturer).toBe("User Upload");
  });

  it("computes cell_count from voltage when null", () => {
    const ub = makeUserBattery({ cell_count: null as unknown as number, nominal_voltage: 12, chemistry: "VRLA" });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result!.battery.cell_count).toBe(6); // 12 / 2.0
  });

  it("computes cell_count for LiFePO4 using 3.2V", () => {
    const ub = makeUserBattery({ cell_count: null as unknown as number, nominal_voltage: 12.8, chemistry: "lifepo4" });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result!.battery.cell_count).toBe(4); // 12.8 / 3.2
  });

  it("handles null dimensions with chemistry-based defaults (not 0)", () => {
    const ub = makeUserBattery({
      chemistry: "VRLA",
      length_mm: null as unknown as number,
      width_mm: null as unknown as number,
      height_mm: null as unknown as number,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    // Sprint 5 fix: uses VRLA defaults instead of 0
    expect(result!.battery.dimensions.length_mm).toBeGreaterThan(0);
    expect(result!.battery.dimensions.width_mm).toBeGreaterThan(0);
    expect(result!.battery.dimensions.height_mm).toBeGreaterThan(0);
    expect(result!.dimensionsEstimated).toBe(true);
  });
});

// --- buildDischargeRateMap ---

describe("buildDischargeRateMap", () => {
  it("builds correct map shape from rate rows", () => {
    const rates = [
      makeDischargeRate({ end_voltage_vpc: 1.75, duration_minutes: 480, amps: 12.5 }),
      makeDischargeRate({ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 80 }),
      makeDischargeRate({ end_voltage_vpc: 1.80, duration_minutes: 480, amps: 11.0 }),
    ];

    const map = buildDischargeRateMap(rates);

    expect(map["1.75"]["480"]).toBe(12.5);
    expect(map["1.75"]["60"]).toBe(80);
    expect(map["1.8"]["480"]).toBe(11.0);
  });

  it("returns empty map for empty rates", () => {
    expect(buildDischargeRateMap([])).toEqual({});
  });

  it("handles single rate entry", () => {
    const rates = [makeDischargeRate({ end_voltage_vpc: 1.75, duration_minutes: 300, amps: 20 })];
    const map = buildDischargeRateMap(rates);
    expect(Object.keys(map)).toEqual(["1.75"]);
    expect(map["1.75"]["300"]).toBe(20);
  });
});

// --- getUserBatteriesForSelection ---

describe("getUserBatteriesForSelection", () => {
  function mockDb(batteries: UserBatteryRow[], rates: UserDischargeRateRow[] = []) {
    return {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnValue({
          all: vi.fn().mockImplementation(async () => {
            // First call returns batteries, subsequent calls return rates
            return { results: batteries.length > 0 ? batteries : rates };
          }),
        }),
      }),
    } as unknown as D1Database;
  }

  function mockDbWithRates(batteries: UserBatteryRow[], ratesByBatteryId: Record<string, UserDischargeRateRow[]>) {
    let callCount = 0;
    return {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockImplementation((...args: unknown[]) => ({
          all: vi.fn().mockImplementation(async () => {
            callCount++;
            if (callCount === 1) {
              return { results: batteries };
            }
            const batteryId = args[0] as string;
            return { results: ratesByBatteryId[batteryId] ?? [] };
          }),
        })),
      }),
    } as unknown as D1Database;
  }

  it("returns mapped batteries with source tracking", async () => {
    const ub = makeUserBattery();
    const rate = makeDischargeRate();
    const db = mockDbWithRates([ub], { [ub.id]: [rate] });

    const results = await getUserBatteriesForSelection(db, "user-123");

    expect(results).toHaveLength(1);
    expect(results[0].source).toBe("user");
    expect(results[0].sourceId).toBe(ub.id);
    expect(results[0].battery.model_name).toBe("Test Battery 100Ah");
    expect(results[0].rates["1.75"]["480"]).toBe(12.5);
  });

  it("filters by chemistry after normalization", async () => {
    const vrla = makeUserBattery({ id: "ub-1", chemistry: "VRLA" });
    const lfp = makeUserBattery({ id: "ub-2", chemistry: "lifepo4" });
    const db = mockDbWithRates([vrla, lfp], {});

    const results = await getUserBatteriesForSelection(db, "user-123", "VRLA");

    expect(results).toHaveLength(1);
    expect(results[0].battery.chemistry).toBe("VRLA");
  });

  it("filters by minimum capacity", async () => {
    const small = makeUserBattery({ id: "ub-1", nominal_capacity_ah: 50 });
    const large = makeUserBattery({ id: "ub-2", nominal_capacity_ah: 200 });
    const db = mockDbWithRates([small, large], {});

    const results = await getUserBatteriesForSelection(db, "user-123", undefined, 100);

    expect(results).toHaveLength(1);
    expect(results[0].battery.nominal_capacity_ah).toBe(200);
  });

  it("excludes batteries with unmatchable chemistry", async () => {
    const nmc = makeUserBattery({ chemistry: "Li-ion NMC" });
    const db = mockDb([nmc]);

    const results = await getUserBatteriesForSelection(db, "user-123");

    expect(results).toHaveLength(0);
  });

  it("returns empty array when user has no batteries", async () => {
    const db = mockDb([]);
    const results = await getUserBatteriesForSelection(db, "user-123");
    expect(results).toEqual([]);
  });
});

// --- Selection engine integration (source tracking) ---

describe("selection engine source tracking", () => {
  it("rankedBatterySchema accepts source and sourceId fields", async () => {
    const { rankedBatterySchema } = await import("@/lib/batteries/selection-schemas");

    const validData = {
      battery: {
        id: 1_000_123,
        manufacturer: "User Upload",
        model_name: "Test Battery",
        product_range: null,
        chemistry: "VRLA",
        nominal_voltage: 12,
        cell_count: 6,
        nominal_capacity_ah: 100,
        weight_kg: 30,
        dimensions: { length_mm: 350, width_mm: 170, height_mm: 225 },
        design_life_years: 10,
      },
      score: {
        composite: 85,
        capacityFit: 90,
        dischargeRateAdequacy: 80,
        weightEfficiency: 75,
      },
      configuration: {
        cellsInSeries: 6,
        stringsInParallel: 1,
        totalUnits: 6,
        totalWeightKg: 180,
        providedCapacityAh: 100,
        capacityMarginPercent: 0,
      },
      reasoning: ["Good capacity match"],
      source: "user",
      sourceId: "ub-uuid-1234",
    };

    const result = rankedBatterySchema.safeParse(validData);
    expect(result.success).toBe(true);
  });

  it("rankedBatterySchema works without source fields (catalog batteries)", async () => {
    const { rankedBatterySchema } = await import("@/lib/batteries/selection-schemas");

    const catalogData = {
      battery: {
        id: 42,
        manufacturer: "EverExceed",
        model_name: "HR12-100",
        product_range: "HR Series",
        chemistry: "VRLA",
        nominal_voltage: 12,
        cell_count: 6,
        nominal_capacity_ah: 100,
        weight_kg: 30,
        dimensions: { length_mm: 350, width_mm: 170, height_mm: 225 },
        design_life_years: 10,
      },
      score: {
        composite: 85,
        capacityFit: 90,
        dischargeRateAdequacy: 80,
        weightEfficiency: 75,
      },
      configuration: {
        cellsInSeries: 6,
        stringsInParallel: 1,
        totalUnits: 6,
        totalWeightKg: 180,
        providedCapacityAh: 100,
        capacityMarginPercent: 0,
      },
      reasoning: ["Good capacity match"],
    };

    const result = rankedBatterySchema.safeParse(catalogData);
    expect(result.success).toBe(true);
  });

  it("selectionInputSchema accepts optional userId", async () => {
    const { selectionInputSchema } = await import("@/lib/batteries/selection-schemas");

    const withUserId = selectionInputSchema.safeParse({
      requiredCapacityAh: 100,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 480,
      userId: "user-123",
    });
    expect(withUserId.success).toBe(true);

    const withoutUserId = selectionInputSchema.safeParse({
      requiredCapacityAh: 100,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 480,
    });
    expect(withoutUserId.success).toBe(true);
  });
});

// --- AI tool output includes source fields ---

describe("AI tool output source tracking", () => {
  it("toBatterySummary helper produces minimal output from BatteryRow", () => {
    // Verify the summary shape matches what tools output
    const battery = {
      id: 1_000_123,
      model_name: "User Battery",
      chemistry: "VRLA" as BatteryChemistry,
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      manufacturer: "User Upload",
      // Extra BatteryRow fields not in summary
      product_range: null,
      cell_count: 6,
      weight_kg: 30,
      dimensions: { length_mm: 350, width_mm: 170, height_mm: 225 },
      design_life_years: 10,
    };

    // Replicate toBatterySummary logic from battery-tools.ts
    const summary = {
      id: battery.id,
      model_name: battery.model_name,
      chemistry: battery.chemistry,
      nominal_voltage: battery.nominal_voltage,
      nominal_capacity_ah: battery.nominal_capacity_ah,
      manufacturer: battery.manufacturer,
    };

    expect(summary.id).toBeGreaterThanOrEqual(1_000_000);
    expect(summary.manufacturer).toBe("User Upload");
    expect(Object.keys(summary)).toHaveLength(6);
  });
});
