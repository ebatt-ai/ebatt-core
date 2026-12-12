import { describe, it, expect, vi } from "vitest";
import {
  approveListing,
  createListing,
  listActiveListings,
  listListings,
  softDeleteListing,
  updateListing,
} from "@/lib/vendor-listings/listings-queries";
import type { VendorListingRow } from "@/lib/vendor-listings/types";
import type { VendorListingCreateInput } from "@/lib/vendor-listings/listings-schemas";

function makeRow(overrides: Partial<VendorListingRow> = {}): VendorListingRow {
  return {
    id: "listing-1",
    manufacturer_id: 1,
    category: "battery",
    product_name: "PowerWall X",
    brand: "Ebatt",
    model: "PWX-5",
    specifications_json: JSON.stringify({
      category: "battery",
      chemistry: "LFP",
      capacity_kwh: 5,
      voltage: 48,
      cycle_life: 6000,
    }),
    price_amount: 4999,
    price_currency: "AUD",
    price_type: "unit",
    moq: 1,
    lead_time_days: 14,
    warranty_years: 10,
    country_code: "AU",
    region_code: "NSW",
    service_area_json: null,
    certifications_json: null,
    status: "pending",
    available: 1,
    rejection_reason: null,
    listed_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    expires_at: null,
    deleted_at: null,
    ...overrides,
  };
}

interface MockHandle {
  db: { prepare: ReturnType<typeof vi.fn> };
  prepareSpy: ReturnType<typeof vi.fn>;
  binds: unknown[][];
  lastSql: () => string;
}

function makeDb(handlers: {
  first?: (sql: string, binds: unknown[]) => unknown;
  all?: (sql: string, binds: unknown[]) => { results?: VendorListingRow[] };
  run?: (sql: string, binds: unknown[]) => { meta: { changes: number } };
}): MockHandle {
  const binds: unknown[][] = [];
  let lastSql = "";
  const prepareSpy = vi.fn((sql: string) => {
    lastSql = sql;
    let currentBind: unknown[] = [];
    const stmt = {
      bind: vi.fn((...args: unknown[]) => {
        currentBind = args;
        binds.push(args);
        return stmt;
      }),
      first: vi.fn(async () => handlers.first?.(sql, currentBind) ?? null),
      all: vi.fn(async () => handlers.all?.(sql, currentBind) ?? { results: [] }),
      run: vi.fn(async () => handlers.run?.(sql, currentBind) ?? { meta: { changes: 0 } }),
    };
    return stmt;
  });
  return {
    db: { prepare: prepareSpy },
    prepareSpy,
    binds,
    lastSql: () => lastSql,
  };
}

const baseInput: VendorListingCreateInput = {
  category: "battery",
  product_name: "PowerWall X",
  specifications_json: {
    category: "battery",
    chemistry: "LFP",
    capacity_kwh: 5,
    voltage: 48,
    cycle_life: 6000,
  },
  price_currency: "AUD",
  price_type: "unit",
  moq: 1,
};

describe("createListing", () => {
  it("returns inserted row with status='pending', available=1, deleted_at=null", async () => {
    const inserted = makeRow();
    const handle = makeDb({ first: () => inserted });
    const row = await createListing(handle.db as never, 1, baseInput);
    expect(row.status).toBe("pending");
    expect(row.available).toBe(1);
    expect(row.deleted_at).toBeNull();
    expect(handle.lastSql()).toMatch(/INSERT INTO vendor_listings/);
    expect(handle.binds[0]?.[1]).toBe(1);
  });
});

describe("listListings (owner scope)", () => {
  it("scopes WHERE clause to manufacturer_id and returns only that vendor's rows", async () => {
    const vendor1Rows = [makeRow({ id: "a", manufacturer_id: 1 })];
    const handle = makeDb({
      all: (_sql, binds) =>
        binds[0] === 1
          ? { results: vendor1Rows }
          : { results: [] },
    });
    const rows = await listListings(handle.db as never, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].manufacturer_id).toBe(1);
    expect(handle.lastSql()).toMatch(/WHERE manufacturer_id = \?/);

    const empty = await listListings(handle.db as never, 2);
    expect(empty).toHaveLength(0);
  });
});

describe("listActiveListings (public read)", () => {
  it("SQL filters by status='active' AND available=1 AND deleted_at IS NULL", async () => {
    const handle = makeDb({ all: () => ({ results: [makeRow({ status: "active" })] }) });
    await listActiveListings(handle.db as never, { countryCode: "AU", category: "battery" });
    const sql = handle.lastSql();
    expect(sql).toMatch(/status = 'active'/);
    expect(sql).toMatch(/available = 1/);
    expect(sql).toMatch(/deleted_at IS NULL/);
  });
});

describe("updateListing (cross-owner guard)", () => {
  it("returns null when no row matches (id, manufacturer_id) — cross-owner write rejected", async () => {
    const handle = makeDb({ first: () => null });
    const result = await updateListing(handle.db as never, "listing-1", 2, {
      product_name: "Hijack",
    });
    expect(result).toBeNull();
    expect(handle.lastSql()).toMatch(/manufacturer_id = \?/);
  });
});

describe("approveListing", () => {
  it("flips status pending→active and bumps updated_at", async () => {
    const approved = makeRow({ status: "active", updated_at: 1_700_001_000 });
    const handle = makeDb({ first: () => approved });
    const row = await approveListing(handle.db as never, "listing-1");
    expect(row?.status).toBe("active");
    const sql = handle.lastSql();
    expect(sql).toMatch(/status = 'active'/);
    expect(sql).toMatch(/updated_at = unixepoch\(\)/);
  });
});

describe("softDeleteListing", () => {
  it("UPDATEs deleted_at; subsequent listListings excludes the row via deleted_at IS NULL", async () => {
    let deletedFlag = false;
    const handle = makeDb({
      run: () => {
        deletedFlag = true;
        return { meta: { changes: 1 } };
      },
      all: () =>
        deletedFlag
          ? { results: [] }
          : { results: [makeRow()] },
    });

    const before = await listListings(handle.db as never, 1);
    expect(before).toHaveLength(1);

    const del = await softDeleteListing(handle.db as never, "listing-1", 1);
    expect(del.deleted).toBe(true);
    const delSql = handle.lastSql();
    expect(delSql).toMatch(/SET deleted_at = unixepoch\(\)/);
    expect(delSql).toMatch(/deleted_at IS NULL/);

    const after = await listListings(handle.db as never, 1);
    expect(after).toHaveLength(0);
  });
});
