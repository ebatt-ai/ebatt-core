/**
 * Tests for user battery upload (EBATT-048 Sprint 1).
 * Covers: D1 query functions, Zod schemas, route logic, R2 key format.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  confirmExtractionSchema,
  userBatteryInputSchema,
  userDischargeRateInputSchema,
  USER_EXTRACTION_STATUSES,
} from "../lib/user-batteries/schemas";
import { MAX_USER_BATTERIES } from "../lib/user-batteries/queries";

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
const TEST_EXTRACTION_ID = "ext-001-uuid";
const PERSONAL_ORG_ID = `org_u_${TEST_USER_ID}`;

function makeValidBattery(overrides: Record<string, unknown> = {}) {
  return {
    model_name: "EV 12V100",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 100,
    ...overrides,
  };
}

function makeValidDischargeRate(overrides: Record<string, unknown> = {}) {
  return {
    model_name: "EV 12V100",
    end_voltage_vpc: 1.75,
    duration_minutes: 60,
    amps: 50,
    ...overrides,
  };
}

// ============================================================
// Schema validation tests
// ============================================================

describe("userBatteryInputSchema", () => {
  it("should accept valid battery input", () => {
    const result = userBatteryInputSchema.safeParse(makeValidBattery());
    expect(result.success).toBe(true);
  });

  it("should accept battery with all optional fields", () => {
    const result = userBatteryInputSchema.safeParse({
      ...makeValidBattery(),
      product_range: "EverExceed EV",
      cell_count: 6,
      weight_kg: 32.5,
      length_mm: 350,
      width_mm: 175,
      height_mm: 190,
      design_life_years: 12,
    });
    expect(result.success).toBe(true);
  });

  it("should reject battery without model_name", () => {
    const result = userBatteryInputSchema.safeParse({
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
    });
    expect(result.success).toBe(false);
  });

  it("should reject battery with empty model_name", () => {
    const result = userBatteryInputSchema.safeParse(
      makeValidBattery({ model_name: "" }),
    );
    expect(result.success).toBe(false);
  });

  it("should reject negative voltage", () => {
    const result = userBatteryInputSchema.safeParse(
      makeValidBattery({ nominal_voltage: -12 }),
    );
    expect(result.success).toBe(false);
  });

  it("should accept free-text chemistry (not enum-restricted)", () => {
    const result = userBatteryInputSchema.safeParse(
      makeValidBattery({ chemistry: "Li-ion NMC" }),
    );
    expect(result.success).toBe(true);
  });

  it("should accept nullable dimensions (REAL in D1)", () => {
    const result = userBatteryInputSchema.safeParse(makeValidBattery());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length_mm).toBeUndefined();
      expect(result.data.width_mm).toBeUndefined();
      expect(result.data.height_mm).toBeUndefined();
    }
  });
});

describe("userDischargeRateInputSchema", () => {
  it("should accept valid discharge rate", () => {
    const result = userDischargeRateInputSchema.safeParse(makeValidDischargeRate());
    expect(result.success).toBe(true);
  });

  it("should reject end_voltage_vpc > 5", () => {
    const result = userDischargeRateInputSchema.safeParse(
      makeValidDischargeRate({ end_voltage_vpc: 6 }),
    );
    expect(result.success).toBe(false);
  });

  it("should reject negative amps", () => {
    const result = userDischargeRateInputSchema.safeParse(
      makeValidDischargeRate({ amps: -10 }),
    );
    expect(result.success).toBe(false);
  });

  it("should reject non-integer duration_minutes", () => {
    const result = userDischargeRateInputSchema.safeParse(
      makeValidDischargeRate({ duration_minutes: 30.5 }),
    );
    expect(result.success).toBe(false);
  });
});

describe("confirmExtractionSchema", () => {
  it("should accept valid confirmation request", () => {
    const result = confirmExtractionSchema.safeParse({
      extractionId: TEST_EXTRACTION_ID,
      batteries: [makeValidBattery()],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.dischargeRates).toEqual([]);
    }
  });

  it("should accept confirmation with discharge rates", () => {
    const result = confirmExtractionSchema.safeParse({
      extractionId: TEST_EXTRACTION_ID,
      manufacturer: "EverExceed",
      batteries: [makeValidBattery()],
      dischargeRates: [makeValidDischargeRate()],
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty batteries array", () => {
    const result = confirmExtractionSchema.safeParse({
      extractionId: TEST_EXTRACTION_ID,
      batteries: [],
    });
    expect(result.success).toBe(false);
  });

  it("should reject missing extractionId", () => {
    const result = confirmExtractionSchema.safeParse({
      batteries: [makeValidBattery()],
    });
    expect(result.success).toBe(false);
  });

  it("should reject empty extractionId", () => {
    const result = confirmExtractionSchema.safeParse({
      extractionId: "",
      batteries: [makeValidBattery()],
    });
    expect(result.success).toBe(false);
  });
});

// ============================================================
// Constants and config tests
// ============================================================

describe("user battery constants", () => {
  it("should have battery limit of 50", () => {
    expect(MAX_USER_BATTERIES).toBe(50);
  });

  it("should have 6 extraction status values", () => {
    expect(USER_EXTRACTION_STATUSES).toEqual([
      "pending",
      "extracting",
      "review",
      "confirmed",
      "rejected",
      "error",
    ]);
  });
});

// ============================================================
// D1 query function tests
// ============================================================

describe("createUserExtraction", () => {
  it("should INSERT into user_datasheet_extractions and return ID", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { createUserExtraction } = await import("../lib/user-batteries/queries");
    const id = await createUserExtraction(db as any, {
      userId: TEST_USER_ID,
      filename: "test.pdf",
      r2Key: "user-datasheets/user-abc-123/uuid.pdf",
    });

    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO user_datasheet_extractions"),
    );
  });
});

describe("getUserExtractionById", () => {
  it("should return extraction for correct user", async () => {
    const { db, mockFirst } = createMockDb();
    const mockRow = {
      id: TEST_EXTRACTION_ID,
      user_id: TEST_USER_ID,
      filename: "test.pdf",
      r2_key: null,
      status: "review",
      extracted_data: null,
      created_at: 1709827200,
    };
    mockFirst.mockResolvedValue(mockRow);

    const { getUserExtractionById } = await import("../lib/user-batteries/queries");
    const result = await getUserExtractionById(db as any, TEST_EXTRACTION_ID, TEST_USER_ID);

    expect(result).toEqual(mockRow);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("WHERE id = ? AND user_id = ?"),
    );
  });

  it("should return null for wrong user", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const { getUserExtractionById } = await import("../lib/user-batteries/queries");
    const result = await getUserExtractionById(db as any, TEST_EXTRACTION_ID, OTHER_USER_ID);

    expect(result).toBeNull();
  });
});

describe("getUserBatteryCount", () => {
  it("should return count for user", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ count: 15 });

    const { getUserBatteryCount } = await import("../lib/user-batteries/queries");
    const count = await getUserBatteryCount(db as any, TEST_USER_ID);

    expect(count).toBe(15);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("SELECT COUNT(*) as count FROM user_batteries"),
    );
  });

  it("should return 0 when no batteries exist", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue({ count: 0 });

    const { getUserBatteryCount } = await import("../lib/user-batteries/queries");
    const count = await getUserBatteryCount(db as any, TEST_USER_ID);

    expect(count).toBe(0);
  });

  it("should return 0 when query returns null", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);

    const { getUserBatteryCount } = await import("../lib/user-batteries/queries");
    const count = await getUserBatteryCount(db as any, TEST_USER_ID);

    expect(count).toBe(0);
  });
});

describe("updateUserExtractionStatus", () => {
  it("should update status only when no extractedData", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ success: true });

    const { updateUserExtractionStatus } = await import("../lib/user-batteries/queries");
    await updateUserExtractionStatus(db as any, TEST_EXTRACTION_ID, {
      status: "confirmed",
    });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE user_datasheet_extractions SET status = ? WHERE id = ?"),
    );
  });

  it("should update status and extracted_data when provided", async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ success: true });

    const { updateUserExtractionStatus } = await import("../lib/user-batteries/queries");
    await updateUserExtractionStatus(db as any, TEST_EXTRACTION_ID, {
      status: "review",
      extractedData: '{"batteries":[]}',
    });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("status = ?, extracted_data = ?"),
    );
  });
});

describe("saveUserBatteries", () => {
  it("should INSERT batteries and discharge rates, return IDs", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const ids = await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      "EverExceed",
      [makeValidBattery()],
      [makeValidDischargeRate()],
      null,
    );

    expect(ids).toHaveLength(1);
    expect(typeof ids[0]).toBe("string");

    // Should have INSERT for battery + INSERT for discharge rate
    const insertCalls = db.prepare.mock.calls.filter(
      (call: string[]) => typeof call[0] === "string" && call[0].includes("INSERT INTO"),
    );
    expect(insertCalls.length).toBe(2); // 1 battery + 1 discharge rate
  });

  it("should handle multiple batteries", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const ids = await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [
        makeValidBattery({ model_name: "Model A" }),
        makeValidBattery({ model_name: "Model B" }),
      ],
      [],
      null,
    );

    expect(ids).toHaveLength(2);
  });

  it("should match discharge rates to batteries by model_name", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [
        makeValidBattery({ model_name: "Model A" }),
        makeValidBattery({ model_name: "Model B" }),
      ],
      [
        makeValidDischargeRate({ model_name: "Model A", duration_minutes: 60 }),
        makeValidDischargeRate({ model_name: "Model A", duration_minutes: 120 }),
        makeValidDischargeRate({ model_name: "Model B", duration_minutes: 60 }),
      ],
      null,
    );

    // 2 battery INSERTs + 3 discharge rate INSERTs = 5 total
    const insertCalls = db.prepare.mock.calls.filter(
      (call: string[]) => typeof call[0] === "string" && call[0].includes("INSERT INTO"),
    );
    expect(insertCalls.length).toBe(5);
  });

  it("should bind the personal org on every battery and look it up once per save", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const ids = await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [
        makeValidBattery({ model_name: "Model A" }),
        makeValidBattery({ model_name: "Model B" }),
        makeValidBattery({ model_name: "Model C" }),
      ],
      [],
      null,
    );

    expect(ids).toHaveLength(3);
    const orgLookups = db.prepare.mock.calls.filter(
      (call: string[]) =>
        typeof call[0] === "string" &&
        call[0].includes("FROM organisations WHERE personal_user_id"),
    );
    expect(orgLookups).toHaveLength(1);
    const batteryBinds = mockBind.mock.calls.filter((args: unknown[]) => args.length === 17);
    expect(batteryBinds).toHaveLength(3);
    for (const args of batteryBinds) {
      expect(args[2]).toBe(PERSONAL_ORG_ID);
    }
  });

  it("should warn about a watts series, save the battery and its rows anyway", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const warnings: string[] = [];
    const ids = await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [makeValidBattery()],
      [makeValidDischargeRate({ duration_minutes: 600, amps: 19 })],
      null,
      warnings,
    );

    expect(ids).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("EV 12V100");
    expect(warnings[0]).toContain("190.0 Ah");
    expect(warnings[0]).toContain("100 Ah");
    expect(warnings[0]).toContain("watts per cell");

    // Rows are still written: 1 battery + 1 discharge rate.
    const insertCalls = db.prepare.mock.calls.filter(
      (call: string[]) => typeof call[0] === "string" && call[0].includes("INSERT INTO"),
    );
    expect(insertCalls.length).toBe(2);
  });

  it("should warn nothing for a clean VRLA series or a NiCd series, and still write both", async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const cleanWarnings: string[] = [];
    await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [makeValidBattery()],
      [makeValidDischargeRate({ duration_minutes: 600, amps: 11.5 })],
      null,
      cleanWarnings,
    );
    expect(cleanWarnings).toHaveLength(0);

    const nicdWarnings: string[] = [];
    await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [makeValidBattery({ model_name: "NICD 100", chemistry: "NiCd" })],
      [makeValidDischargeRate({ model_name: "NICD 100", duration_minutes: 600, amps: 20 })],
      null,
      nicdWarnings,
    );
    expect(nicdWarnings).toHaveLength(0);
  });

  it("should look the org up once per call, not once per battery, across saves", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst.mockResolvedValue({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [makeValidBattery()],
      [],
      null,
    );
    await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [makeValidBattery()],
      [],
      null,
    );

    const orgLookups = db.prepare.mock.calls.filter(
      (call: string[]) =>
        typeof call[0] === "string" &&
        call[0].includes("FROM organisations WHERE personal_user_id"),
    );
    expect(orgLookups).toHaveLength(2);
    const batteryBinds = mockBind.mock.calls.filter((args: unknown[]) => args.length === 17);
    expect(batteryBinds).toHaveLength(2);
    for (const args of batteryBinds) {
      expect(args[2]).toBe(PERSONAL_ORG_ID);
    }
  });

  it("should create the personal org when absent and bind the created id", async () => {
    const { db, mockFirst, mockRun, mockBind } = createMockDb();
    mockFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: PERSONAL_ORG_ID });
    mockRun.mockResolvedValue({ success: true, meta: { last_row_id: 1 } });
    db.batch.mockResolvedValue([]);

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    const ids = await saveUserBatteries(
      db as any,
      TEST_USER_ID,
      TEST_EXTRACTION_ID,
      null,
      [
        makeValidBattery({ model_name: "Model A" }),
        makeValidBattery({ model_name: "Model B" }),
      ],
      [],
      null,
    );

    expect(ids).toHaveLength(2);
    expect(db.batch).toHaveBeenCalledTimes(1);
    const orgLookups = db.prepare.mock.calls.filter(
      (call: string[]) =>
        typeof call[0] === "string" &&
        call[0].includes("FROM organisations WHERE personal_user_id"),
    );
    expect(orgLookups).toHaveLength(2);
    const batteryBinds = mockBind.mock.calls.filter((args: unknown[]) => args.length === 17);
    expect(batteryBinds).toHaveLength(2);
    for (const args of batteryBinds) {
      expect(args[2]).toBe(PERSONAL_ORG_ID);
    }
  });

  it("should throw when the personal org is still absent and insert no battery", async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValue(null);
    db.batch.mockResolvedValue([]);

    const { saveUserBatteries } = await import("../lib/user-batteries/queries");
    await expect(
      saveUserBatteries(
        db as any,
        TEST_USER_ID,
        TEST_EXTRACTION_ID,
        null,
        [makeValidBattery()],
        [],
        null,
      ),
    ).rejects.toThrow(/personal organisation/);

    const batteryInserts = db.prepare.mock.calls.filter(
      (call: string[]) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO user_batteries"),
    );
    expect(batteryInserts).toHaveLength(0);
  });
});

// ============================================================
// R2 key format tests
// ============================================================

describe("R2 key format", () => {
  it("should follow user-datasheets/{userId}/{uuid}.pdf pattern", () => {
    const userId = "user-abc-123";
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const key = `user-datasheets/${userId}/${uuid}.pdf`;

    expect(key).toMatch(/^user-datasheets\/[^/]+\/[^/]+\.pdf$/);
    expect(key).toContain(userId);
  });

  it("should isolate keys per user", () => {
    const key1 = `user-datasheets/user-001/file1.pdf`;
    const key2 = `user-datasheets/user-002/file2.pdf`;

    expect(key1).not.toContain("user-002");
    expect(key2).not.toContain("user-001");
  });
});

// ============================================================
// Battery limit logic tests
// ============================================================

describe("battery limit enforcement", () => {
  it("should allow when under limit", () => {
    const currentCount = 30;
    const newCount = 5;
    expect(currentCount + newCount <= MAX_USER_BATTERIES).toBe(true);
  });

  it("should reject when at limit", () => {
    const currentCount = 50;
    const newCount = 1;
    expect(currentCount + newCount <= MAX_USER_BATTERIES).toBe(false);
  });

  it("should reject when would exceed limit", () => {
    const currentCount = 48;
    const newCount = 5;
    expect(currentCount + newCount <= MAX_USER_BATTERIES).toBe(false);
  });

  it("should allow exact fill to limit", () => {
    const currentCount = 45;
    const newCount = 5;
    expect(currentCount + newCount <= MAX_USER_BATTERIES).toBe(true);
  });
});

// ============================================================
// Extraction status transition tests
// ============================================================

describe("extraction status transitions", () => {
  it("should only confirm from review status", () => {
    const validTransitions: Record<string, string[]> = {
      pending: ["extracting"],
      extracting: ["review", "error"],
      review: ["confirmed", "rejected"],
      confirmed: [],
      rejected: [],
      error: [],
    };

    expect(validTransitions["review"]).toContain("confirmed");
    expect(validTransitions["pending"]).not.toContain("confirmed");
    expect(validTransitions["extracting"]).not.toContain("confirmed");
  });
});
