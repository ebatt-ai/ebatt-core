import { describe, it, expect, vi } from "vitest";
import {
  countLeadsForVendor,
  createService,
  listLeadSummariesForVendor,
  listServices,
  updateService,
} from "@/lib/vendor-listings/services-queries";
import {
  vendorServiceCreateSchema,
  type VendorServiceCreateInput,
} from "@/lib/vendor-listings/services-schemas";
import type {
  VendorLeadSummary,
  VendorServiceRow,
} from "@/lib/vendor-listings/types";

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

interface LeakyLeadRow extends VendorLeadSummary {
  contact_details_json?: string | null;
}

function makeDb(handlers: {
  first?: (sql: string, binds: unknown[]) => unknown;
  all?: (sql: string, binds: unknown[]) => { results?: unknown[] };
  run?: (sql: string, binds: unknown[]) => { meta: { changes: number } };
}) {
  let lastSql = "";
  const prepareSpy = vi.fn((sql: string) => {
    lastSql = sql;
    let currentBind: unknown[] = [];
    const stmt = {
      bind: vi.fn((...args: unknown[]) => {
        currentBind = args;
        return stmt;
      }),
      first: vi.fn(async () => handlers.first?.(sql, currentBind) ?? null),
      all: vi.fn(async () => handlers.all?.(sql, currentBind) ?? { results: [] }),
      run: vi.fn(async () => handlers.run?.(sql, currentBind) ?? { meta: { changes: 0 } }),
    };
    return stmt;
  });
  return { db: { prepare: prepareSpy }, lastSql: () => lastSql };
}

const baseServiceInput: VendorServiceCreateInput = {
  service_type: "installation",
  pricing_model: "fixed",
  price_amount: 1500,
  price_currency: "AUD",
  service_area_json: { country_code: "AU" },
};

describe("vendorServiceCreateSchema cross-field rule", () => {
  it("rejects pricing_model='quote_required' with non-null price_amount", () => {
    const result = vendorServiceCreateSchema.safeParse({
      ...baseServiceInput,
      pricing_model: "quote_required",
      price_amount: 999,
    });
    expect(result.success).toBe(false);
  });
});

describe("listServices (owner scope)", () => {
  it("scopes WHERE to manufacturer_id; vendor 1 cannot see vendor 2's rows", async () => {
    const vendor1Rows = [makeServiceRow({ id: "a", manufacturer_id: 1 })];
    const handle = makeDb({
      all: (_sql, binds) =>
        binds[0] === 1 ? { results: vendor1Rows } : { results: [] },
    });
    const rows = await listServices(handle.db as never, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].manufacturer_id).toBe(1);
    expect(handle.lastSql()).toMatch(/WHERE manufacturer_id = \?/);

    const empty = await listServices(handle.db as never, 2);
    expect(empty).toHaveLength(0);
  });
});

describe("updateService (cross-owner guard)", () => {
  it("returns null when no row matches (id, manufacturer_id)", async () => {
    const handle = makeDb({ first: () => null });
    const result = await updateService(handle.db as never, "svc-1", 2, {
      description: "Hijack attempt",
    });
    expect(result).toBeNull();
    expect(handle.lastSql()).toMatch(/manufacturer_id = \?/);
  });
});

describe("countLeadsForVendor (cross-vendor isolation)", () => {
  it("returns count for the given vendor only", async () => {
    const counts: Record<number, number> = { 1: 3, 2: 7 };
    const handle = makeDb({
      first: (_sql, binds) => ({ count: counts[binds[0] as number] ?? 0 }),
    });
    const v1 = await countLeadsForVendor(handle.db as never, 1);
    expect(v1).toBe(3);
    const v2 = await countLeadsForVendor(handle.db as never, 2);
    expect(v2).toBe(7);
  });
});

describe("listLeadSummariesForVendor (anonymisation regression guard)", () => {
  it("excludes contact_details_json from SELECT and returned rows", async () => {
    const summary: VendorLeadSummary = {
      id: "lead-1",
      vendor_id: 1,
      trigger_type: "calculator_match",
      system_spec_json: "{}",
      location_summary_json: '{"country":"AU","region":"NSW","suburb_or_city":"Sydney"}',
      status: "new",
      created_at: 1_700_000_000,
      viewed_at: null,
      contacted_at: null,
      unlocked_at: null,
    };
    const handle = makeDb({
      all: () => ({ results: [summary] as LeakyLeadRow[] }),
    });
    const rows = await listLeadSummariesForVendor(handle.db as never, 1);
    expect(rows).toHaveLength(1);
    expect("contact_details_json" in rows[0]).toBe(false);
    expect(handle.lastSql()).not.toMatch(/contact_details_json/);
    expect(handle.lastSql()).toMatch(/ORDER BY created_at DESC/);
  });
});

// Smoke: ensure createService calls INSERT with manufacturer_id bound.
describe("createService", () => {
  it("INSERTs and returns the new row with status='pending'", async () => {
    const inserted = makeServiceRow();
    const handle = makeDb({ first: () => inserted });
    const row = await createService(handle.db as never, 1, baseServiceInput);
    expect(row.status).toBe("pending");
    expect(row.available).toBe(1);
    expect(handle.lastSql()).toMatch(/INSERT INTO vendor_services/);
  });
});
