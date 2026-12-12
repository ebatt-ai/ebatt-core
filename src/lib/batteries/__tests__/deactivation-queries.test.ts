/**
 * EBATT-319 Sprint 1 — reader-filter blast radius + derived flags.
 * Verifies the NORMATIVE §2 map: the deactivated filter is added to
 * getBatteries + searchBatteries ONLY; getBatteryById / getBatteryByModelName
 * stay unfiltered but surface `deactivated`; `has_discharge_data` is derived;
 * setBatteryDeactivated writes/reads the lifecycle column; and the closed
 * batteryRowSchema still parses an old-shape row without the new fields.
 *
 * Colocated in its own file (not appended to queries.test.ts, already 296 lines)
 * to keep both files under the 300-line gate.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getBatteries,
  getBatteryById,
  searchBatteries,
  getBatteryByModelName,
  setBatteryDeactivated,
} from "../queries";
import { batteryRowSchema } from "../schemas";

// --- Mock D1 Database (single shared statement spy, mirrors queries.test.ts) ---

interface BatchResult {
  results: unknown[];
  success: boolean;
  meta: Record<string, unknown>;
}

function createMockDb() {
  const mockStatement = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn(),
    all: vi.fn(),
    run: vi.fn(),
  };

  // EBATT-715: the moved writers run one db.batch; a case overrides the result it needs.
  const mockBatch = vi.fn(async (statements: unknown[]): Promise<BatchResult[]> =>
    statements.map(() => ({ results: [], success: true, meta: {} })));

  const db = {
    prepare: vi.fn().mockReturnValue(mockStatement),
    batch: mockBatch,
    dump: vi.fn(),
    exec: vi.fn(),
    _statement: mockStatement,
    _batch: mockBatch,
  };

  return db;
}

const sampleBatteryDbRow = {
  id: 1,
  manufacturer_name: "EverExceed",
  model_name: "SR100-2",
  product_range: "EE Standard",
  chemistry: "VRLA",
  nominal_voltage: 2,
  cell_count: 1,
  nominal_capacity_ah: 100,
  weight_kg: 8.5,
  length_mm: 171,
  width_mm: 111,
  height_mm: 330,
  design_life_years: 20,
};

const emptyMeta = {
  duration: 1,
  size_after: 0,
  rows_read: 0,
  rows_written: 0,
  last_row_id: 0,
  changes: 0,
};

const listQuery = { page: 1, limit: 50, sort: "model_name", order: "asc" } as const;

describe("EBATT-319 reader filter — getBatteries / searchBatteries", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    db._statement.first.mockResolvedValue({ count: 0 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: emptyMeta });
  });

  it("getBatteries: both the count and data queries filter out deactivated rows", async () => {
    await getBatteries(db as any, EBATT_VISIBILITY, { ...listQuery });

    const countSql = db.prepare.mock.calls[0][0];
    const dataSql = db.prepare.mock.calls[1][0];
    expect(countSql).toContain("b.deactivated_at IS NULL");
    expect(dataSql).toContain("b.deactivated_at IS NULL");
    // has_discharge_data is derived on the DATA query only, never the count query
    expect(dataSql).toContain("AS has_discharge_data");
    expect(countSql).not.toContain("has_discharge_data");
  });

  it("searchBatteries: both the count and data queries filter out deactivated rows", async () => {
    await searchBatteries(db as any, EBATT_VISIBILITY, { query: "SR", page: 1, limit: 50 });

    const countSql = db.prepare.mock.calls[0][0];
    const dataSql = db.prepare.mock.calls[1][0];
    expect(countSql).toContain("b.deactivated_at IS NULL");
    expect(dataSql).toContain("b.deactivated_at IS NULL");
    expect(dataSql).toContain("AS has_discharge_data");
  });
});

describe("EBATT-319 getBatteryById — unfiltered + flags", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: emptyMeta });
  });

  it("does NOT filter deactivated but SELECTs deactivated_at + has_discharge_data", async () => {
    db._statement.first.mockResolvedValue(sampleBatteryDbRow);
    await getBatteryById(db as any, EBATT_VISIBILITY, 1);

    const batterySql = db.prepare.mock.calls[0][0];
    expect(batterySql).not.toContain("b.deactivated_at IS NULL");
    expect(batterySql).toContain("b.deactivated_at");
    expect(batterySql).toContain("AS has_discharge_data");
  });

  it("maps deactivated:true when deactivated_at is set, and omits the key when null", async () => {
    db._statement.first.mockResolvedValue({ ...sampleBatteryDbRow, deactivated_at: 1699999999 });
    const active = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect(active!.battery.deactivated).toBe(true);

    db._statement.first.mockResolvedValue({ ...sampleBatteryDbRow, deactivated_at: null });
    const restored = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect("deactivated" in restored!.battery).toBe(false);
  });

  it("derives has_discharge_data: 1 → true, 0 → false, absent → key absent", async () => {
    db._statement.first.mockResolvedValue({ ...sampleBatteryDbRow, has_discharge_data: 1 });
    const withData = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect(withData!.battery.has_discharge_data).toBe(true);

    db._statement.first.mockResolvedValue({ ...sampleBatteryDbRow, has_discharge_data: 0 });
    const noData = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect(noData!.battery.has_discharge_data).toBe(false);

    db._statement.first.mockResolvedValue({ ...sampleBatteryDbRow });
    const absent = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect("has_discharge_data" in absent!.battery).toBe(false);
  });
});

describe("EBATT-319 getBatteryByModelName — unfiltered + flag", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("does NOT add the deactivated filter and returns the deactivated flag", async () => {
    db._statement.first.mockResolvedValue({ id: 1, manufacturer_id: 2, deactivated_at: 1699999999 });
    const deactivated = await getBatteryByModelName(db as any, "ebatt", "SR100-2");
    expect(db.prepare.mock.calls[0][0]).not.toContain("deactivated_at IS NULL");
    expect(deactivated).toEqual({ id: 1, manufacturer_id: 2, deactivated: true });

    db._statement.first.mockResolvedValue({ id: 1, manufacturer_id: 2, deactivated_at: null });
    const active = await getBatteryByModelName(db as any, "ebatt", "SR100-2");
    expect(active!.deactivated).toBe(false);
  });

  it("returns null when the model is not found", async () => {
    db._statement.first.mockResolvedValue(null);
    expect(await getBatteryByModelName(db as any, "ebatt", "nope")).toBeNull();
  });
});

describe("EBATT-319 setBatteryDeactivated", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("deactivate returns changes + a non-null deactivated_at", async () => {
    db._batch.mockResolvedValueOnce([
      { results: [{ deactivated_at: 1699999999 }], success: true, meta: {} },
      { results: [], success: true, meta: {} },
      { results: [], success: true, meta: {} },
    ]);
    const result = await setBatteryDeactivated(db as any, 1, true);
    expect(db.prepare.mock.calls[0][0]).toContain("unixepoch()");
    expect(result).toEqual({ changes: 1, deactivated_at: 1699999999 });
  });

  it("runs one batch: the battery write first, then the brand and product statements", async () => {
    db._batch.mockResolvedValueOnce([
      { results: [{ deactivated_at: 1699999999 }], success: true, meta: {} },
      { results: [], success: true, meta: {} },
      { results: [], success: true, meta: {} },
    ]);

    await setBatteryDeactivated(db as any, 1, true);

    expect(db._batch).toHaveBeenCalledTimes(1);
    expect(db._batch.mock.calls[0][0]).toHaveLength(3);
    expect(db.prepare.mock.calls[0][0]).toContain("UPDATE batteries SET deactivated_at");
    expect(db.prepare.mock.calls[1][0]).toContain("INSERT INTO brands");
    expect(db.prepare.mock.calls[2][0]).toContain("INSERT INTO products");
  });

  it("reactivate clears deactivated_at to null", async () => {
    db._batch.mockResolvedValueOnce([
      { results: [{ deactivated_at: null }], success: true, meta: {} },
      { results: [], success: true, meta: {} },
      { results: [], success: true, meta: {} },
    ]);
    const result = await setBatteryDeactivated(db as any, 1, false);
    expect(db.prepare.mock.calls[0][0]).toContain("NULL");
    expect(result).toEqual({ changes: 1, deactivated_at: null });
  });

  it("surfaces changes:0 for an unknown battery (empty RETURNING result)", async () => {
    db._batch.mockResolvedValueOnce([
      { results: [], success: true, meta: {} },
      { results: [], success: true, meta: {} },
      { results: [], success: true, meta: {} },
    ]);
    const result = await setBatteryDeactivated(db as any, 999, true);
    expect(result).toEqual({ changes: 0, deactivated_at: null });
  });
});

describe("EBATT-319 closed-contract discipline", () => {
  it("batteryRowSchema still parses an old-shape row without the new optional fields", () => {
    const oldShape = {
      id: 1,
      manufacturer: "EverExceed",
      model_name: "SR100-2",
      product_range: "EE Standard",
      chemistry: "VRLA",
      nominal_voltage: 2,
      cell_count: 1,
      nominal_capacity_ah: 100,
      weight_kg: 8.5,
      dimensions: { length_mm: 171, width_mm: 111, height_mm: 330 },
      design_life_years: 20,
    };
    const parsed = batteryRowSchema.parse(oldShape);
    expect(parsed.has_discharge_data).toBeUndefined();
    expect(parsed.deactivated).toBeUndefined();
  });
});
