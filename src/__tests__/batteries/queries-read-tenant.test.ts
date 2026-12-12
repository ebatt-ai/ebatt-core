/**
 * Tenant visibility of the read-path query functions (EBATT-234 Sprint 3a;
 * rewritten for EBATT-BUGFIX-1531 to honour the tenant's catalog_scope).
 * Every case pins BOTH the tenant clause in the SQL AND the full bind array, so
 * the tenant binds come first and every filter/paging bind follows in order.
 * The last block pins that the write-side lookups did NOT widen; the rest of
 * write-path tenancy lives in queries-tenant.test.ts.
 *
 * selectBatteries forwarding is covered in selection-engine.test.ts.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getBatteries,
  getBatteryById,
  searchBatteries,
  getManufacturers,
  getBatchDischargeRates,
  getBatteryByModelName,
  upsertBattery,
} from "@/lib/batteries/queries";
import type { BatteryVisibility } from "@/lib/batteries/visibility";

// Build a chainable D1 mock (same pattern as queries-tenant.test.ts:15-23)
function makeD1Mock() {
  const mockRun = vi.fn();
  const mockFirst = vi.fn().mockResolvedValue({ count: 0 });
  const mockAll = vi.fn().mockResolvedValue({ results: [], success: true, meta: {} });
  const mockBind = vi.fn().mockReturnValue({ first: mockFirst, run: mockRun, all: mockAll });
  // getManufacturers takes no bind params, so it calls `.prepare(sql).all()` directly.
  // The double must answer on the UN-BOUND path as well as the bound one.
  const mockPrepare = vi
    .fn()
    .mockReturnValue({ bind: mockBind, first: mockFirst, run: mockRun, all: mockAll });
  // EBATT-715: upsertBattery writes through one db.batch (insert/update + brand + product).
  const mockBatch = vi.fn().mockResolvedValue([
    { results: [{ id: 10 }], success: true, meta: {} },
    { results: [], success: true, meta: {} },
    { results: [], success: true, meta: {} },
  ]);
  const db = { prepare: mockPrepare, batch: mockBatch } as unknown as D1Database;
  return { db, mockPrepare, mockBind, mockFirst, mockRun, mockAll, mockBatch };
}

const SINGLE = "b.tenant_id = ?";
const PLUS_GLOBAL = "b.tenant_id IN (?, ?)";

interface ScopeCase {
  label: string;
  visibility: BatteryVisibility;
  where: string;
  tenantBinds: string[];
}

/** The spec table, plus a second non-default tenant under tenant_only (the pre-fix SQL). */
const SCOPE_CASES: ScopeCase[] = [
  { label: "kereru tenant_plus_global", visibility: { tenantId: "kereru", scope: "tenant_plus_global" }, where: PLUS_GLOBAL, tenantBinds: ["kereru", "ebatt"] },
  { label: "kereru tenant_only", visibility: { tenantId: "kereru", scope: "tenant_only" }, where: SINGLE, tenantBinds: ["kereru"] },
  { label: "kereru global", visibility: { tenantId: "kereru", scope: "global" }, where: SINGLE, tenantBinds: ["ebatt"] },
  { label: "ebatt tenant_plus_global", visibility: { tenantId: "ebatt", scope: "tenant_plus_global" }, where: SINGLE, tenantBinds: ["ebatt"] },
  { label: "ebatt tenant_only", visibility: { tenantId: "ebatt", scope: "tenant_only" }, where: SINGLE, tenantBinds: ["ebatt"] },
  { label: "ebatt global", visibility: { tenantId: "ebatt", scope: "global" }, where: SINGLE, tenantBinds: ["ebatt"] },
  { label: "atlas tenant_only", visibility: { tenantId: "atlas", scope: "tenant_only" }, where: SINGLE, tenantBinds: ["atlas"] },
];

function expectClause(sql: string, c: ScopeCase, next: string): void {
  expect(sql).toContain(`WHERE ${c.where} AND ${next}`);
  if (c.where === SINGLE) expect(sql).not.toContain(PLUS_GLOBAL);
}

describe.each(SCOPE_CASES)("read functions — $label", (c) => {
  it("getBatteryById binds the visibility then the id", async () => {
    const { db, mockPrepare, mockBind, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    await getBatteryById(db, c.visibility, 42);

    expectClause(mockPrepare.mock.calls[0][0] as string, c, "b.id = ?");
    expect(mockBind.mock.calls[0]).toEqual([...c.tenantBinds, 42]);
  });

  it("getBatteries count and data queries bind visibility, filters, then paging", async () => {
    const { db, mockPrepare, mockBind } = makeD1Mock();

    await getBatteries(db, c.visibility, { chemistry: "VRLA", page: 2, limit: 10, sort: "model_name", order: "asc" });

    for (const call of mockPrepare.mock.calls) {
      expectClause(call[0] as string, c, "b.deactivated_at IS NULL");
    }
    expect(mockBind.mock.calls[0]).toEqual([...c.tenantBinds, "VRLA"]);
    expect(mockBind.mock.calls[1]).toEqual([...c.tenantBinds, "VRLA", 10, 10]);
  });

  it("searchBatteries binds visibility, filters, then paging, with no m.tenant_id", async () => {
    const { db, mockPrepare, mockBind } = makeD1Mock();

    await searchBatteries(db, c.visibility, { page: 1, limit: 10, chemistry: "LiFePO4" });

    for (const call of mockPrepare.mock.calls) {
      const sql = call[0] as string;
      expectClause(sql, c, "b.deactivated_at IS NULL");
      // #290: manufacturers has no tenant_id column; the JOIN stays only for m.name.
      expect(sql).not.toContain("m.tenant_id");
      expect(sql).toContain("JOIN manufacturers m");
    }
    expect(mockBind.mock.calls[0]).toEqual([...c.tenantBinds, "LiFePO4"]);
    expect(mockBind.mock.calls[1]).toEqual([...c.tenantBinds, "LiFePO4", 10, 0]);
  });

  it("getBatchDischargeRates binds the visibility then the battery ids", async () => {
    const { db, mockPrepare, mockBind } = makeD1Mock();

    await getBatchDischargeRates(db, c.visibility, [10, 20]);

    const sql = mockPrepare.mock.calls[0][0] as string;
    expect(sql).toContain("JOIN batteries b");
    expectClause(sql, c, "dr.battery_id IN (?,?)");
    expect(mockBind.mock.calls[0]).toEqual([...c.tenantBinds, 10, 20]);
  });
});

describe("getBatteryById — no visible row", () => {
  it("returns null when D1 finds no row for the visibility+id combination", async () => {
    const { db, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getBatteryById(db, { tenantId: "kereru", scope: "tenant_only" }, 42);
    expect(result).toBeNull();
  });
});

describe("searchBatteries — row mapping", () => {
  it("a chemistry-only search returns mapped rows without throwing", async () => {
    const { db, mockFirst, mockAll } = makeD1Mock();
    mockFirst.mockResolvedValueOnce({ count: 1 });
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 7,
          manufacturer_name: "Saft",
          model_name: "LSH20",
          product_range: "LS",
          chemistry: "LiFePO4",
          nominal_voltage: 3.6,
          cell_count: 1,
          nominal_capacity_ah: 13,
          weight_kg: 0.1,
          length_mm: 33,
          width_mm: 33,
          height_mm: 61,
          design_life_years: 10,
        },
      ],
      success: true,
      meta: {},
    });

    const result = await searchBatteries(db, { tenantId: "kereru", scope: "tenant_plus_global" }, {
      page: 1,
      limit: 10,
      chemistry: "LiFePO4",
    });

    expect(result.batteries).toHaveLength(1);
    expect(result.batteries[0].id).toBe(7);
    expect(result.pagination.total).toBe(1);
  });
});

// AMENDED 2026-05-23: manufacturers are global reference data per the
// EBATT-234 amendment. The tenantId parameter is retained for API stability
// but is NOT used as a SQL filter. See queries.ts and migration 0043.

describe("getManufacturers — global (no tenant filter)", () => {
  it("SQL does NOT include WHERE tenant_id (manufacturers are global)", async () => {
    const { db, mockPrepare, mockAll } = makeD1Mock();
    mockAll.mockResolvedValueOnce({ results: [], success: true, meta: {} });

    await getManufacturers(db, "ebatt");

    const sql = mockPrepare.mock.calls[0][0] as string;
    expect(sql).not.toContain("WHERE tenant_id");
    expect(sql).not.toContain("tenant_id");
  });

  it("returns the same global manufacturer set regardless of tenantId arg", async () => {
    const { db, mockPrepare, mockAll } = makeD1Mock();
    const rows = [{ id: 1, name: "Saft", country: "FR", website_url: null }];
    mockAll.mockResolvedValue({ results: rows, success: true, meta: {} });

    const rEbatt = await getManufacturers(db, "ebatt");
    const rAtlas = await getManufacturers(db, "atlas");

    expect(rEbatt).toEqual(rows);
    expect(rAtlas).toEqual(rows);
    const sql1 = mockPrepare.mock.calls[0][0] as string;
    const sql2 = mockPrepare.mock.calls[1][0] as string;
    expect(sql1).toBe(sql2);
  });
});

describe("getBatchDischargeRates — chunking", () => {
  it("returns empty Map for empty batteryIds without hitting D1", async () => {
    const { db, mockPrepare } = makeD1Mock();

    const result = await getBatchDischargeRates(db, EBATT_VISIBILITY, []);

    expect(result.size).toBe(0);
    expect(mockPrepare.mock.calls).toHaveLength(0);
  });

  it("keeps every statement within D1's 100 bound-parameter cap", async () => {
    const { db, mockPrepare, mockBind } = makeD1Mock();
    const ids = Array.from({ length: 99 }, (_, i) => i + 1);

    await getBatchDischargeRates(db, { tenantId: "kereru", scope: "tenant_plus_global" }, ids);

    expect(mockPrepare.mock.calls).toHaveLength(2);
    expect(mockBind.mock.calls[0]).toEqual(["kereru", "ebatt", ...ids.slice(0, 98)]);
    expect(mockBind.mock.calls[1]).toEqual(["kereru", "ebatt", 99]);
    for (const args of mockBind.mock.calls) expect(args.length).toBeLessThanOrEqual(100);
  });
});

describe("write-side lookups stay tenant-only (EBATT-BUGFIX-1531 must-not)", () => {
  it("getBatteryByModelName binds only the caller's tenant, never the global owner", async () => {
    const { db, mockPrepare, mockBind, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    await getBatteryByModelName(db, "kereru", "EV2-200");

    const sql = mockPrepare.mock.calls[0][0] as string;
    expect(sql).toContain("WHERE tenant_id = ? AND model_name = ?");
    expect(sql).not.toContain("IN (");
    expect(mockBind.mock.calls[0]).toEqual(["kereru", "EV2-200"]);
  });

  it("upsertBattery's existence check binds only the caller's tenant", async () => {
    const { db, mockPrepare, mockBind, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce(null);

    await upsertBattery(db, {
      tenant_id: "kereru", manufacturer_id: 1, model_name: "EV2-200", chemistry: "VRLA",
      nominal_voltage: 2.0, cell_count: 1, nominal_capacity_ah: 200, length_mm: 200, width_mm: 150, height_mm: 300,
    });

    const existenceSql = mockPrepare.mock.calls[1][0] as string;
    expect(existenceSql).toContain("WHERE tenant_id = ? AND manufacturer_id = ? AND model_name = ?");
    expect(existenceSql).not.toContain("IN (");
    expect(mockBind.mock.calls[1]).toEqual(["kereru", 1, "EV2-200"]);
    expect(mockBind.mock.calls.flat()).not.toContain("ebatt");
  });
});

describe("EBATT-715 read SELECTs carry review_status and the DV-3 basis columns", () => {
  const COLUMNS = [
    "b.review_status",
    "b.capacity_rate_hours",
    "b.end_cell_voltage",
    "b.capacity_ref_temp_c",
  ] as const;

  function expectDataSelectOnly(sqls: string[], dataIndex: number): void {
    sqls.forEach((sql, index) => {
      for (const column of COLUMNS) {
        if (index === dataIndex) expect(sql).toContain(column);
        else expect(sql).not.toContain(column);
      }
    });
  }

  it("getBatteries selects them on the data query, never on the count query", async () => {
    const { db, mockPrepare } = makeD1Mock();

    await getBatteries(db, EBATT_VISIBILITY, { page: 1, limit: 10, sort: "model_name", order: "asc" });

    const sqls = mockPrepare.mock.calls.map((call) => call[0] as string);
    expect(sqls).toHaveLength(2);
    expectDataSelectOnly(sqls, 1);
  });

  it("getBatteryById selects them on its data query", async () => {
    const { db, mockPrepare, mockFirst } = makeD1Mock();
    mockFirst.mockResolvedValueOnce(null);

    await getBatteryById(db, EBATT_VISIBILITY, 42);

    const sqls = mockPrepare.mock.calls.map((call) => call[0] as string);
    expect(sqls).toHaveLength(1);
    expectDataSelectOnly(sqls, 0);
  });

  it("searchBatteries selects them on the data query, never on the count query", async () => {
    const { db, mockPrepare } = makeD1Mock();

    await searchBatteries(db, EBATT_VISIBILITY, { page: 1, limit: 10, query: "SR" });

    const sqls = mockPrepare.mock.calls.map((call) => call[0] as string);
    expect(sqls).toHaveLength(2);
    expectDataSelectOnly(sqls, 1);
  });
});
