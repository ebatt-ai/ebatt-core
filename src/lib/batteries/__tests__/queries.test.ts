/**
 * Tests for battery D1 query functions (EBATT-022).
 * Uses mock D1 database to test query logic without a real database.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getBatteries,
  getBatteryById,
  searchBatteries,
  getManufacturers,
} from "../queries";

// --- Mock D1 Database ---

function createMockDb() {
  const mockStatement = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn(),
    all: vi.fn(),
    run: vi.fn(),
  };

  const db = {
    prepare: vi.fn().mockReturnValue(mockStatement),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
    _statement: mockStatement,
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

const sampleDischargeRows = [
  { end_voltage_vpc: 1.85, duration_minutes: 5, amps: 450 },
  { end_voltage_vpc: 1.85, duration_minutes: 10, amps: 310 },
  { end_voltage_vpc: 1.80, duration_minutes: 5, amps: 520 },
  { end_voltage_vpc: 1.80, duration_minutes: 10, amps: 355 },
];

describe("getBatteries", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return batteries with pagination defaults", async () => {
    db._statement.first.mockResolvedValue({ count: 2 });
    db._statement.all.mockResolvedValue({
      results: [sampleBatteryDbRow],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getBatteries(db as any, EBATT_VISIBILITY, {
      page: 1,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });

    expect(result.batteries).toHaveLength(1);
    expect(result.batteries[0].manufacturer).toBe("EverExceed");
    expect(result.batteries[0].dimensions.length_mm).toBe(171);
    expect(result.pagination.total).toBe(2);
    expect(result.pagination.total_pages).toBe(1);
  });

  it("should apply chemistry filter", async () => {
    db._statement.first.mockResolvedValue({ count: 11 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    await getBatteries(db as any, EBATT_VISIBILITY, {
      chemistry: "LiFePO4",
      page: 1,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });

    // Verify the count query includes the WHERE clause
    const countCall = db.prepare.mock.calls[0][0];
    expect(countCall).toContain("WHERE");
    expect(countCall).toContain("b.chemistry = ?");

    // Verify bind was called with the chemistry value
    expect(db._statement.bind.mock.calls[0]).toContain("LiFePO4");
  });

  it("should apply multiple filters simultaneously", async () => {
    db._statement.first.mockResolvedValue({ count: 5 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    await getBatteries(db as any, EBATT_VISIBILITY, {
      chemistry: "VRLA",
      voltage: 2,
      min_capacity: 100,
      max_capacity: 500,
      page: 1,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });

    const countCall = db.prepare.mock.calls[0][0];
    expect(countCall).toContain("b.chemistry = ?");
    expect(countCall).toContain("b.nominal_voltage = ?");
    expect(countCall).toContain("b.nominal_capacity_ah >= ?");
    expect(countCall).toContain("b.nominal_capacity_ah <= ?");
  });

  it("should calculate correct pagination for page 2", async () => {
    db._statement.first.mockResolvedValue({ count: 95 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    const result = await getBatteries(db as any, EBATT_VISIBILITY, {
      page: 2,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });

    expect(result.pagination.page).toBe(2);
    expect(result.pagination.total).toBe(95);
    expect(result.pagination.total_pages).toBe(2);

    // Verify offset = (2-1) * 50 = 50
    const dataBindCall = db._statement.bind.mock.calls[1];
    expect(dataBindCall).toContain(50); // limit
    expect(dataBindCall).toContain(50); // offset
  });

  it("should handle zero results", async () => {
    db._statement.first.mockResolvedValue({ count: 0 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    const result = await getBatteries(db as any, EBATT_VISIBILITY, {
      chemistry: "NiCd",
      page: 1,
      limit: 50,
      sort: "model_name",
      order: "asc",
    });

    expect(result.batteries).toHaveLength(0);
    expect(result.pagination.total).toBe(0);
    expect(result.pagination.total_pages).toBe(0);
  });
});

describe("getBatteryById", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return battery with discharge rates grouped by end-voltage", async () => {
    db._statement.first.mockResolvedValue(sampleBatteryDbRow);
    db._statement.all.mockResolvedValue({
      results: sampleDischargeRows,
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 4, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getBatteryById(db as any, EBATT_VISIBILITY, 1);

    expect(result).not.toBeNull();
    expect(result!.battery.id).toBe(1);
    expect(result!.battery.model_name).toBe("SR100-2");

    // Discharge rates grouped by voltage
    expect(result!.discharge_rates["1.85"]).toBeDefined();
    expect(result!.discharge_rates["1.85"]["5"]).toBe(450);
    expect(result!.discharge_rates["1.85"]["10"]).toBe(310);
    expect(result!.discharge_rates["1.8"]).toBeDefined();
    expect(result!.discharge_rates["1.8"]["5"]).toBe(520);
  });

  it("should return null for non-existent battery", async () => {
    db._statement.first.mockResolvedValue(null);

    const result = await getBatteryById(db as any, EBATT_VISIBILITY, 999);
    expect(result).toBeNull();
  });

  it("should return empty discharge rates for battery with no rates", async () => {
    db._statement.first.mockResolvedValue(sampleBatteryDbRow);
    db._statement.all.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getBatteryById(db as any, EBATT_VISIBILITY, 1);
    expect(result).not.toBeNull();
    expect(Object.keys(result!.discharge_rates)).toHaveLength(0);
  });
});

describe("searchBatteries", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should apply text search with LIKE on model, range, and manufacturer", async () => {
    db._statement.first.mockResolvedValue({ count: 3 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    await searchBatteries(db as any, EBATT_VISIBILITY, {
      query: "OPzV",
      page: 1,
      limit: 50,
    });

    const countCall = db.prepare.mock.calls[0][0];
    expect(countCall).toContain("b.model_name LIKE ?");
    expect(countCall).toContain("b.product_range LIKE ?");
    expect(countCall).toContain("m.name LIKE ?");

    // Verify bind includes %OPzV% three times (for the three LIKE clauses)
    const bindArgs = db._statement.bind.mock.calls[0];
    expect(bindArgs.filter((a: unknown) => a === "%OPzV%")).toHaveLength(3);
  });

  it("should combine text search with capacity filter", async () => {
    db._statement.first.mockResolvedValue({ count: 1 });
    db._statement.all.mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 } });

    await searchBatteries(db as any, EBATT_VISIBILITY, {
      query: "SR",
      min_capacity: 100,
      max_capacity: 500,
      page: 1,
      limit: 50,
    });

    const countCall = db.prepare.mock.calls[0][0];
    expect(countCall).toContain("LIKE ?");
    expect(countCall).toContain("b.nominal_capacity_ah >= ?");
    expect(countCall).toContain("b.nominal_capacity_ah <= ?");
  });
});

describe("getManufacturers", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return list of manufacturers", async () => {
    db._statement.all.mockResolvedValue({
      results: [
        { id: 1, name: "EverExceed", country: "China", website_url: "https://www.everexceed.com" },
      ],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getManufacturers(db as any, 'ebatt');
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("EverExceed");
    expect(result[0].country).toBe("China");
  });

  it("should return empty array when no manufacturers exist", async () => {
    db._statement.all.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
    });

    const result = await getManufacturers(db as any, 'ebatt');
    expect(result).toHaveLength(0);
  });
});
