/**
 * Focused tests for tenant-scoped queries (EBATT-234 Sprint 2a, amended 2026-05-23).
 *
 * AMENDMENT NOTE: original tests asserted manufacturers-per-tenant + cross-tenant FK guard.
 * D1's remote API doesn't honor PRAGMA foreign_keys = OFF, so the migration was
 * simplified to ALTER-TABLE-only on batteries; manufacturers stay global reference data.
 * These tests reflect the new semantics:
 *   - upsertManufacturer: global by name (tenant_id field on params is no-op)
 *   - upsertBattery: no cross-tenant FK guard — any tenant can reference any manufacturer
 *   - getBatteryByModelName: still tenant-scoped (battery rows ARE tenant-scoped)
 */
import { describe, it, expect, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  upsertManufacturer,
  upsertBattery,
  getBatteryByModelName,
} from "@/lib/batteries/queries";

// Build a chainable D1 mock where mockFirst and mockRun can be sequenced
function makeD1Mock() {
  const mockRun = vi.fn();
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockBind = vi.fn().mockReturnValue({ first: mockFirst, run: mockRun, all: mockAll });
  const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
  // EBATT-715: upsertBattery writes through one db.batch (insert/update + brand + product).
  const mockBatch = vi.fn().mockResolvedValue([]);
  const db = { prepare: mockPrepare, batch: mockBatch } as unknown as D1Database;
  return { db, mockPrepare, mockBind, mockFirst, mockRun, mockAll, mockBatch };
}

/** One batch result per statement: the battery write first, then brand and product. */
function insertBatch(id: number) {
  return [
    { results: [{ id }], success: true, meta: {} },
    { results: [], success: true, meta: {} },
    { results: [], success: true, meta: {} },
  ];
}

function updateBatch() {
  return [
    { results: [], success: true, meta: {} },
    { results: [], success: true, meta: {} },
    { results: [], success: true, meta: {} },
  ];
}

// --- upsertManufacturer — global by name ---

describe("upsertManufacturer — global by name", () => {
  it("inserts a new manufacturer with name only (no tenant_id column)", async () => {
    const { db, mockFirst, mockRun } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);
    mockRun.mockResolvedValueOnce({ meta: { last_row_id: 5 } });

    const id = await upsertManufacturer(db, {
      tenant_id: 'ebatt',  // accepted, but no-op
      name: 'Saft',
      country: 'FR',
    });

    expect(id).toBe(5);
    // Verify the INSERT SQL does NOT reference tenant_id (manufacturers is global)
    const prepareCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const insertCalls = prepareCalls.filter((args: unknown[]) =>
      (args[0] as string).startsWith('INSERT INTO manufacturers'),
    );
    expect(insertCalls.length).toBe(1);
    expect(insertCalls[0][0]).not.toMatch(/tenant_id/);
  });

  it("two upserts with the same name (different tenants) return the SAME id (manufacturers shared globally)", async () => {
    const { db, mockFirst, mockRun } = makeD1Mock();

    // First call: 'ebatt' tenant — no existing → insert id=1
    mockFirst.mockResolvedValueOnce(null);
    mockRun.mockResolvedValueOnce({ meta: { last_row_id: 1 } });
    const idEbatt = await upsertManufacturer(db, { tenant_id: 'ebatt', name: 'Saft' });

    // Second call: 'atlas' tenant — lookup by name finds the existing row, returns id=1
    mockFirst.mockResolvedValueOnce({ id: 1 });
    const idAtlas = await upsertManufacturer(db, { tenant_id: 'atlas', name: 'Saft' });

    expect(idEbatt).toBe(1);
    expect(idAtlas).toBe(1); // same id — manufacturers are shared
    expect(mockRun).toHaveBeenCalledTimes(1); // only one INSERT
  });

  it("lookup query is by name only (no tenant_id filter)", async () => {
    const { db, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce({ id: 7 });

    await upsertManufacturer(db, { tenant_id: 'ebatt', name: 'EverExceed' });

    const prepareCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const lookupCall = prepareCalls.find((args: unknown[]) =>
      (args[0] as string).startsWith('SELECT id FROM manufacturers'),
    );
    expect(lookupCall).toBeDefined();
    expect(lookupCall![0]).toMatch(/WHERE name = \?/);
    expect(lookupCall![0]).not.toMatch(/tenant_id/);
  });

  it("returns existing id without inserting when name already exists", async () => {
    const { db, mockFirst, mockRun } = makeD1Mock();
    mockFirst.mockResolvedValueOnce({ id: 7 });

    const id = await upsertManufacturer(db, { tenant_id: 'ebatt', name: 'EverExceed' });

    expect(id).toBe(7);
    expect(mockRun).not.toHaveBeenCalled();
  });
});

// --- upsertBattery — no cross-tenant guard, manufacturers are global ---

describe("upsertBattery — manufacturers are global", () => {
  it("succeeds when manufacturer exists (any tenant)", async () => {
    const { db, mockFirst, mockBatch } = makeD1Mock();

    // FK existence check: manufacturer 1 exists
    mockFirst.mockResolvedValueOnce({ id: 1 });
    // Existing-row lookup: no existing battery
    mockFirst.mockResolvedValueOnce(null);
    mockBatch.mockResolvedValueOnce(insertBatch(10));

    const result = await upsertBattery(db, {
      tenant_id: 'ebatt',
      manufacturer_id: 1,
      model_name: 'EV2-200',
      chemistry: 'VRLA',
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 200,
      length_mm: 200,
      width_mm: 150,
      height_mm: 300,
    });

    expect(result.id).toBe(10);
    expect(result.created).toBe(true);
  });

  it("ALLOWS a battery in any tenant to reference a manufacturer regardless of who created the manufacturer", async () => {
    const { db, mockFirst, mockBatch } = makeD1Mock();

    // FK existence: manufacturer 1 exists
    mockFirst.mockResolvedValueOnce({ id: 1 });
    // No existing battery in this tenant
    mockFirst.mockResolvedValueOnce(null);
    mockBatch.mockResolvedValueOnce(insertBatch(20));

    // tenant_id='atlas' battery referencing manufacturer 1 — succeeds (no cross-tenant guard)
    const result = await upsertBattery(db, {
      tenant_id: 'atlas',
      manufacturer_id: 1,
      model_name: 'PowerSafe-SBS',
      chemistry: 'VRLA',
      nominal_voltage: 12,
      cell_count: 6,
      nominal_capacity_ah: 100,
      length_mm: 400,
      width_mm: 200,
      height_mm: 220,
    });

    expect(result.id).toBe(20);
    expect(result.created).toBe(true);
  });

  it("throws when manufacturer_id does not exist", async () => {
    const { db, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    await expect(
      upsertBattery(db, {
        tenant_id: 'ebatt',
        manufacturer_id: 999,
        model_name: 'NonExistent',
        chemistry: 'VRLA',
        nominal_voltage: 2.0,
        cell_count: 1,
        nominal_capacity_ah: 100,
        length_mm: 100,
        width_mm: 100,
        height_mm: 100,
      }),
    ).rejects.toThrow("manufacturer 999 not found");
  });

  it("treats (manufacturer_id, model_name) matches in different tenants as distinct battery rows", async () => {
    const { db, mockFirst, mockBatch } = makeD1Mock();

    // First call: 'ebatt' tenant — FK ok, no existing → INSERT
    mockFirst.mockResolvedValueOnce({ id: 1 });
    mockFirst.mockResolvedValueOnce(null);
    mockBatch.mockResolvedValueOnce(insertBatch(10));

    const resultEbatt = await upsertBattery(db, {
      tenant_id: 'ebatt',
      manufacturer_id: 1,
      model_name: 'EV2-200',
      chemistry: 'VRLA',
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 200,
      length_mm: 200,
      width_mm: 150,
      height_mm: 300,
    });

    // Second call: 'atlas' tenant — same manufacturer_id + model_name, different tenant → INSERT
    mockFirst.mockResolvedValueOnce({ id: 1 });
    mockFirst.mockResolvedValueOnce(null); // existing-row lookup is WHERE tenant_id='atlas', so misses
    mockBatch.mockResolvedValueOnce(insertBatch(20));

    const resultAtlas = await upsertBattery(db, {
      tenant_id: 'atlas',
      manufacturer_id: 1,
      model_name: 'EV2-200',
      chemistry: 'VRLA',
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 200,
      length_mm: 200,
      width_mm: 150,
      height_mm: 300,
    });

    expect(resultEbatt.created).toBe(true);
    expect(resultAtlas.created).toBe(true);
    expect(resultEbatt.id).toBe(10);
    expect(resultAtlas.id).toBe(20);
  });

  it("updates existing battery when (tenant_id, manufacturer_id, model_name) already exists", async () => {
    const { db, mockFirst, mockBatch } = makeD1Mock();

    mockFirst.mockResolvedValueOnce({ id: 1 });
    mockFirst.mockResolvedValueOnce({ id: 5 });
    mockBatch.mockResolvedValueOnce(updateBatch());

    const result = await upsertBattery(db, {
      tenant_id: 'ebatt',
      manufacturer_id: 1,
      model_name: 'EV2-200',
      chemistry: 'VRLA',
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 200,
      length_mm: 200,
      width_mm: 150,
      height_mm: 300,
    });

    expect(result.id).toBe(5);
    expect(result.created).toBe(false);
  });

  it("does NOT query manufacturers.tenant_id (column doesn't exist)", async () => {
    const { db, mockFirst, mockBatch } = makeD1Mock();

    mockFirst.mockResolvedValueOnce({ id: 1 });
    mockFirst.mockResolvedValueOnce(null);
    mockBatch.mockResolvedValueOnce(insertBatch(30));

    await upsertBattery(db, {
      tenant_id: 'ebatt',
      manufacturer_id: 1,
      model_name: 'X',
      chemistry: 'VRLA',
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 100,
      length_mm: 100,
      width_mm: 100,
      height_mm: 100,
    });

    const prepareCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const manufacturerSelect = prepareCalls.find((args: unknown[]) => {
      const sql = args[0] as string;
      return sql.includes('SELECT') && sql.includes('FROM manufacturers');
    });
    expect(manufacturerSelect).toBeDefined();
    expect(manufacturerSelect![0]).not.toMatch(/tenant_id/);
  });
});

// --- getBatteryByModelName — tenant isolation on batteries table ---

describe("getBatteryByModelName — tenant isolation", () => {
  it("returns battery when tenant and model_name match", async () => {
    const { db, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce({ id: 3, manufacturer_id: 1 });

    const result = await getBatteryByModelName(db, 'ebatt', 'EV2-200');

    expect(result).toEqual({ id: 3, manufacturer_id: 1, deactivated: false });
  });

  it("returns null for a battery that exists in a different tenant", async () => {
    const { db, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getBatteryByModelName(db, 'atlas', 'EV2-200');

    expect(result).toBeNull();

    const bindCalls = (db.prepare as ReturnType<typeof vi.fn>)
      .mock.results[0].value.bind.mock.calls;
    expect(bindCalls[0][0]).toBe('atlas');
    expect(bindCalls[0][1]).toBe('EV2-200');
  });
});
