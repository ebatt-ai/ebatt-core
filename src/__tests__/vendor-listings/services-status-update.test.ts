/**
 * Sprint 1 (EBATT-231): status-on-update for vendor_services.
 *
 * Verifies the schema-side admission of `status` on the partial update schema
 * and the queries-side passthrough into the SET clause. The cross-tenant guard
 * (WHERE manufacturer_id = ?) is also re-asserted here so future refactors of
 * updateService() can't quietly drop it while adding the new field.
 */
import { describe, it, expect, vi } from "vitest";
import { updateService } from "@/lib/vendor-listings/services-queries";
import { vendorServiceUpdateSchema } from "@/lib/vendor-listings/services-schemas";
import type { VendorServiceRow } from "@/lib/vendor-listings/types";

function makeServiceRow(overrides: Partial<VendorServiceRow> = {}): VendorServiceRow {
  return {
    id: "svc-1",
    manufacturer_id: 1,
    service_type: "installation",
    description: null,
    pricing_model: "fixed",
    price_amount: 1500,
    price_currency: "AUD",
    country_code: "AU",
    region_code: "NSW",
    service_area_json: JSON.stringify({ country_code: "AU" }),
    certifications_json: null,
    min_system_size_kw: null,
    max_system_size_kw: null,
    response_time_hours: null,
    status: "pending",
    available: 1,
    rejection_reason: null,
    listed_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    deleted_at: null,
    ...overrides,
  };
}

function makeDb(handlers: {
  first?: (sql: string, binds: unknown[]) => unknown;
}) {
  let lastSql = "";
  let lastBinds: unknown[] = [];
  const prepareSpy = vi.fn((sql: string) => {
    lastSql = sql;
    let currentBind: unknown[] = [];
    const stmt = {
      bind: vi.fn((...args: unknown[]) => {
        currentBind = args;
        lastBinds = args;
        return stmt;
      }),
      first: vi.fn(async () => handlers.first?.(sql, currentBind) ?? null),
    };
    return stmt;
  });
  return {
    db: { prepare: prepareSpy },
    lastSql: () => lastSql,
    lastBinds: () => lastBinds,
  };
}

describe("vendorServiceUpdateSchema — status field", () => {
  it("accepts a valid status enum value", () => {
    const result = vendorServiceUpdateSchema.safeParse({ status: "pending" });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid status value with a Zod issue", () => {
    const result = vendorServiceUpdateSchema.safeParse({ status: "invalid" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("status"))).toBe(true);
    }
  });
});

describe("updateService() — status-on-update SET clause", () => {
  it("includes 'status = ?' and binds the value when input.status is set", async () => {
    const updated = makeServiceRow({ status: "pending" });
    const handle = makeDb({ first: () => updated });
    const row = await updateService(handle.db as never, "svc-1", 1, {
      status: "pending",
    });
    expect(row).not.toBeNull();
    expect(handle.lastSql()).toMatch(/status = \?/);
    // Binds end with [serviceId, manufacturerId]; status value precedes them.
    const binds = handle.lastBinds();
    expect(binds).toContain("pending");
    expect(binds.slice(-2)).toEqual(["svc-1", 1]);
  });

  it("omits 'status = ?' from SET clause when input.status is undefined", async () => {
    const updated = makeServiceRow({ description: "Updated copy" });
    const handle = makeDb({ first: () => updated });
    await updateService(handle.db as never, "svc-1", 1, {
      description: "Updated copy",
    });
    expect(handle.lastSql()).not.toMatch(/\bstatus = \?/);
    expect(handle.lastSql()).toMatch(/description = \?/);
    expect(handle.lastSql()).toMatch(/updated_at = unixepoch\(\)/);
  });

  it("returns null when the manufacturer_id guard does not match (cross-tenant)", async () => {
    const handle = makeDb({ first: () => null });
    const row = await updateService(handle.db as never, "svc-1", 999, {
      status: "pending",
    });
    expect(row).toBeNull();
    expect(handle.lastSql()).toMatch(/manufacturer_id = \?/);
  });

  it("round-trips status='pending' end-to-end through schema → query → RETURNING", async () => {
    const parsed = vendorServiceUpdateSchema.parse({ status: "pending" });
    const returned = makeServiceRow({ status: "pending" });
    const handle = makeDb({ first: () => returned });
    const row = await updateService(handle.db as never, "svc-1", 1, parsed);
    expect(row?.status).toBe("pending");
    expect(handle.lastSql()).toMatch(/UPDATE vendor_services/);
    expect(handle.lastSql()).toMatch(/status = \?/);
    expect(handle.lastSql()).toMatch(/RETURNING \*/);
  });
});
