/**
 * Unit tests for importBatteryRows helper (EBATT-235 Sprint 2).
 * Verifies all control-flow branches: cache hits, DB errors, non-Error throws.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryImportRow } from "@/lib/import-export/schemas";

const mockUpsertManufacturer = vi.fn();
const mockUpsertBattery = vi.fn();
vi.mock("@/lib/batteries/queries", () => ({
  upsertManufacturer: (...args: unknown[]) => mockUpsertManufacturer(...args),
  upsertBattery: (...args: unknown[]) => mockUpsertBattery(...args),
  getBatteryByModelName: vi.fn(),
}));

import { importBatteryRows, type BatchedBatteryRow } from "@/lib/import-export/import-engine";

const mockDb = {} as unknown as D1Database;

function row(overrides?: Partial<BatteryImportRow>): BatteryImportRow {
  return {
    manufacturer: "TestCo",
    model_name: "M1",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    length_mm: 407,
    width_mm: 173,
    height_mm: 210,
    product_range: undefined,
    weight_kg: undefined,
    design_life_years: undefined,
    ...overrides,
  };
}

describe("importBatteryRows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsertManufacturer.mockResolvedValue(1);
    mockUpsertBattery.mockResolvedValue({ id: 10, created: true });
  });

  it("empty rows array returns zero counts without DB calls", async () => {
    const result = await importBatteryRows(mockDb, "ebatt", []);

    expect(result).toEqual({ imported: 0, updated: 0, errors: [] });
    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(0);
    expect(mockUpsertBattery).toHaveBeenCalledTimes(0);
  });

  it("single new battery increments imported and calls upserts once each", async () => {
    const rows: BatchedBatteryRow[] = [{ rowNum: 2, data: row() }];

    const result = await importBatteryRows(mockDb, "ebatt", rows);

    expect(result).toEqual({ imported: 1, updated: 0, errors: [] });
    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(1);
    expect(mockUpsertManufacturer).toHaveBeenCalledWith(mockDb, { tenant_id: "ebatt", name: "TestCo" });
    expect(mockUpsertBattery).toHaveBeenCalledTimes(1);
    expect(mockUpsertBattery).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ manufacturer_id: 1 }),
    );
  });

  it("existing battery increments updated when upsertBattery returns created:false", async () => {
    mockUpsertBattery.mockResolvedValue({ id: 10, created: false });
    const rows: BatchedBatteryRow[] = [{ rowNum: 2, data: row() }];

    const result = await importBatteryRows(mockDb, "ebatt", rows);

    expect(result).toEqual({ imported: 0, updated: 1, errors: [] });
  });

  it("manufacturer cache hit — 3 rows same manufacturer calls upsertManufacturer once", async () => {
    const rows: BatchedBatteryRow[] = [
      { rowNum: 2, data: row({ model_name: "M1" }) },
      { rowNum: 3, data: row({ model_name: "M2" }) },
      { rowNum: 4, data: row({ model_name: "M3" }) },
    ];

    await importBatteryRows(mockDb, "ebatt", rows);

    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(1);
    expect(mockUpsertBattery).toHaveBeenCalledTimes(3);
  });

  it("multiple manufacturers — upsertManufacturer called once per unique name with correct ids", async () => {
    mockUpsertManufacturer
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    const rows: BatchedBatteryRow[] = [
      { rowNum: 2, data: row({ manufacturer: "ManufA", model_name: "A1" }) },
      { rowNum: 3, data: row({ manufacturer: "ManufB", model_name: "B1" }) },
    ];

    await importBatteryRows(mockDb, "ebatt", rows);

    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(2);
    expect(mockUpsertManufacturer).toHaveBeenNthCalledWith(1, mockDb, { tenant_id: "ebatt", name: "ManufA" });
    expect(mockUpsertManufacturer).toHaveBeenNthCalledWith(2, mockDb, { tenant_id: "ebatt", name: "ManufB" });
    expect(mockUpsertBattery).toHaveBeenNthCalledWith(
      1,
      mockDb,
      expect.objectContaining({ manufacturer_id: 1 }),
    );
    expect(mockUpsertBattery).toHaveBeenNthCalledWith(
      2,
      mockDb,
      expect.objectContaining({ manufacturer_id: 2 }),
    );
  });

  it("DB error preserves caller-supplied rowNum in error entry", async () => {
    mockUpsertBattery.mockRejectedValue(new Error("D1 constraint violation"));
    const rows: BatchedBatteryRow[] = [{ rowNum: 42, data: row() }];

    const result = await importBatteryRows(mockDb, "ebatt", rows);

    expect(result.imported).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toEqual({ row: 42, message: "D1 constraint violation" });
  });

  it("batch continues past one DB error — remaining rows are processed", async () => {
    mockUpsertBattery
      .mockResolvedValueOnce({ id: 10, created: true })
      .mockRejectedValueOnce(new Error("D1 error"))
      .mockResolvedValueOnce({ id: 12, created: true });
    const rows: BatchedBatteryRow[] = [
      { rowNum: 2, data: row({ model_name: "M1" }) },
      { rowNum: 3, data: row({ model_name: "M2" }) },
      { rowNum: 4, data: row({ model_name: "M3" }) },
    ];

    const result = await importBatteryRows(mockDb, "ebatt", rows);

    expect(result.imported).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3);
    expect(mockUpsertBattery).toHaveBeenCalledTimes(3);
  });

  it("non-Error throw is stringified to 'Unknown database error'", async () => {
    mockUpsertBattery.mockRejectedValue("boom");
    const rows: BatchedBatteryRow[] = [{ rowNum: 5, data: row() }];

    const result = await importBatteryRows(mockDb, "ebatt", rows);

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toBe("Unknown database error");
  });
});
