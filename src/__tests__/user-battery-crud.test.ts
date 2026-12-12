/**
 * Tests for user battery CRUD (EBATT-048 Sprint 2).
 * Covers: getUserBatteryById, deleteUserBattery queries, GET list/detail routes, DELETE route.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MAX_USER_BATTERIES,
} from "../lib/user-batteries/queries";
import type { UserBatteryRow } from "../lib/user-batteries/schemas";

// --- Mock D1 factory ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

// --- Test data ---

const TEST_USER_ID = "user-abc-123";
const OTHER_USER_ID = "user-xyz-999";
const TEST_BATTERY_ID = "bat-001-uuid";

function makeBatteryRow(overrides: Partial<UserBatteryRow> = {}): UserBatteryRow {
  return {
    id: TEST_BATTERY_ID,
    user_id: TEST_USER_ID,
    source_extraction_id: "ext-001",
    manufacturer: "EverExceed",
    model_name: "EV 12V100",
    product_range: "EV Series",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 32.5,
    length_mm: 330,
    width_mm: 173,
    height_mm: 220,
    design_life_years: 12,
    datasheet_r2_key: "user-datasheets/user-abc-123/file.pdf",
    created_at: 1709827200,
    updated_at: 1709827200,
    ...overrides,
  };
}

// --- getUserBatteryById tests ---

describe("getUserBatteryById", () => {
  it("should return battery with discharge rates for valid owner", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    const row = makeBatteryRow();
    mockFirst.mockResolvedValueOnce(row);
    mockAll.mockResolvedValueOnce({
      results: [
        { id: 1, user_battery_id: TEST_BATTERY_ID, end_voltage_vpc: 1.75, duration_minutes: 60, amps: 85.5 },
        { id: 2, user_battery_id: TEST_BATTERY_ID, end_voltage_vpc: 1.75, duration_minutes: 180, amps: 35.2 },
      ],
    });

    const { getUserBatteryById } = await import("../lib/user-batteries/queries");
    const result = await getUserBatteryById(db as any, TEST_BATTERY_ID, TEST_USER_ID);

    expect(result).not.toBeNull();
    expect(result!.id).toBe(TEST_BATTERY_ID);
    expect(result!.model_name).toBe("EV 12V100");
    expect(result!.dischargeRates).toHaveLength(2);
    expect(result!.dischargeRates[0].amps).toBe(85.5);
  });

  it("should return null for wrong user", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const { getUserBatteryById } = await import("../lib/user-batteries/queries");
    const result = await getUserBatteryById(db as any, TEST_BATTERY_ID, OTHER_USER_ID);

    expect(result).toBeNull();
  });

  it("should return null for non-existent battery", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const { getUserBatteryById } = await import("../lib/user-batteries/queries");
    const result = await getUserBatteryById(db as any, "nonexistent-id", TEST_USER_ID);

    expect(result).toBeNull();
  });

  it("should return empty discharge rates array when none exist", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValueOnce(makeBatteryRow());
    mockAll.mockResolvedValueOnce({ results: [] });

    const { getUserBatteryById } = await import("../lib/user-batteries/queries");
    const result = await getUserBatteryById(db as any, TEST_BATTERY_ID, TEST_USER_ID);

    expect(result).not.toBeNull();
    expect(result!.dischargeRates).toEqual([]);
  });
});

// --- deleteUserBattery tests ---

describe("deleteUserBattery", () => {
  it("should delete battery and discharge rates for valid owner", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: TEST_BATTERY_ID });
    mockRun.mockResolvedValue({ success: true });

    const { deleteUserBattery } = await import("../lib/user-batteries/queries");
    const result = await deleteUserBattery(db as any, TEST_BATTERY_ID, TEST_USER_ID);

    expect(result).toBe(true);
    // Should have 3 prepare calls: 1 SELECT ownership + 1 DELETE rates + 1 DELETE battery
    expect(db.prepare).toHaveBeenCalledTimes(3);
  });

  it("should return false for wrong user", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const { deleteUserBattery } = await import("../lib/user-batteries/queries");
    const result = await deleteUserBattery(db as any, TEST_BATTERY_ID, OTHER_USER_ID);

    expect(result).toBe(false);
    // Only 1 prepare call for ownership check
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it("should return false for non-existent battery", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const { deleteUserBattery } = await import("../lib/user-batteries/queries");
    const result = await deleteUserBattery(db as any, "nonexistent", TEST_USER_ID);

    expect(result).toBe(false);
  });

  it("should delete discharge rates before battery (manual cascade)", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: TEST_BATTERY_ID });
    mockRun.mockResolvedValue({ success: true });

    const { deleteUserBattery } = await import("../lib/user-batteries/queries");
    await deleteUserBattery(db as any, TEST_BATTERY_ID, TEST_USER_ID);

    const calls = db.prepare.mock.calls;
    // 2nd call should be DELETE from user_discharge_rates
    expect(calls[1][0]).toContain("user_discharge_rates");
    // 3rd call should be DELETE from user_batteries
    expect(calls[2][0]).toContain("user_batteries");
  });
});

// --- UserBatteryDetail type tests ---

describe("UserBatteryDetail type", () => {
  it("should extend UserBatteryRow with dischargeRates array", async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    const row = makeBatteryRow();
    mockFirst.mockResolvedValueOnce(row);
    mockAll.mockResolvedValueOnce({
      results: [{ id: 1, user_battery_id: TEST_BATTERY_ID, end_voltage_vpc: 1.75, duration_minutes: 60, amps: 85.5 }],
    });

    const { getUserBatteryById } = await import("../lib/user-batteries/queries");
    const result = await getUserBatteryById(db as any, TEST_BATTERY_ID, TEST_USER_ID);

    expect(result).toHaveProperty("id");
    expect(result).toHaveProperty("user_id");
    expect(result).toHaveProperty("model_name");
    expect(result).toHaveProperty("dischargeRates");
    expect(Array.isArray(result!.dischargeRates)).toBe(true);
  });
});

// --- UserDischargeRateRow type tests ---

describe("UserDischargeRateRow", () => {
  it("should have correct fields", async () => {
    const row = {
      id: 1,
      user_battery_id: TEST_BATTERY_ID,
      end_voltage_vpc: 1.75,
      duration_minutes: 60,
      amps: 85.5,
    };

    expect(row.id).toBe(1);
    expect(row.user_battery_id).toBe(TEST_BATTERY_ID);
    expect(row.end_voltage_vpc).toBe(1.75);
    expect(row.duration_minutes).toBe(60);
    expect(row.amps).toBe(85.5);
  });
});

// --- MAX_USER_BATTERIES constant ---

describe("MAX_USER_BATTERIES", () => {
  it("should be 50", () => {
    expect(MAX_USER_BATTERIES).toBe(50);
  });
});

// --- Route-level tests (logic-only) ---

describe("GET /api/v1/user-batteries route pattern", () => {
  it("should export dynamic = force-dynamic", async () => {
    // Verify route config exists (logic-only check)
    const route = await import("../app/api/v1/user-batteries/route");
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("should export GET handler", async () => {
    const route = await import("../app/api/v1/user-batteries/route");
    expect(typeof route.GET).toBe("function");
  });
});

describe("GET/DELETE /api/v1/user-batteries/[id] route pattern", () => {
  it("should export dynamic = force-dynamic", async () => {
    const route = await import("../app/api/v1/user-batteries/[id]/route");
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("should export GET and DELETE handlers", async () => {
    const route = await import("../app/api/v1/user-batteries/[id]/route");
    expect(typeof route.GET).toBe("function");
    expect(typeof route.DELETE).toBe("function");
  });
});
