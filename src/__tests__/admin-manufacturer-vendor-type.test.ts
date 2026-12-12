/**
 * EBATT-325 Sprint 4 — admin query-layer vendor_type tests.
 * Exercises the REAL query functions (no module mock) against a stub D1 db:
 *   1. listManufacturerProfiles maps m.vendor_type → vendorType (null → "battery").
 *   2. updateManufacturerVendorType writes manufacturers.vendor_type via the
 *      manufacturer_profiles subquery, binding [vendorType, profileId].
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  listManufacturerProfiles,
  updateManufacturerVendorType,
} from "@/lib/admin/manufacturer-queries";

interface StubDb {
  db: D1Database;
  binds: unknown[][];
  prepared: string[];
}

function makeDb(opts: {
  countFirst?: unknown;
  allResults?: unknown[];
  runMeta?: { changes: number };
}): StubDb {
  const binds: unknown[][] = [];
  const prepared: string[] = [];
  const db = {
    prepare(sql: string) {
      prepared.push(sql);
      const stmt = {
        bind(...args: unknown[]) {
          binds.push(args);
          return stmt;
        },
        first: async () => opts.countFirst ?? null,
        all: async () => ({ results: opts.allResults ?? [] }),
        run: async () => ({ meta: opts.runMeta ?? { changes: 0 } }),
      };
      return stmt;
    },
  } as unknown as D1Database;
  return { db, binds, prepared };
}

function profileRow(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 1,
    manufacturer_id: 10,
    manufacturer_name: "EverExceed",
    country: "CN",
    profile_status: "active",
    vendor_type: "battery",
    regions_served: "[]",
    chemistries_offered: "[]",
    user_count: 0,
    rfq_count: 0,
    response_count: 0,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

describe("listManufacturerProfiles — vendorType mapping (EBATT-325 Sprint 4)", () => {
  it("maps m.vendor_type to vendorType and defaults null to 'battery'", async () => {
    const { db } = makeDb({
      countFirst: { count: 2 },
      allResults: [
        profileRow({ id: 1, vendor_type: "dc_system" }),
        profileRow({ id: 2, vendor_type: null }),
      ],
    });

    const result = await listManufacturerProfiles(db, { page: 1, limit: 20 });

    expect(result.manufacturers).toHaveLength(2);
    expect(result.manufacturers[0].vendorType).toBe("dc_system");
    expect(result.manufacturers[1].vendorType).toBe("battery");
  });
});

describe("updateManufacturerVendorType (EBATT-325 Sprint 4)", () => {
  it("updates manufacturers.vendor_type via the profile subquery, binding [vendorType, profileId]", async () => {
    const { db, binds, prepared } = makeDb({ runMeta: { changes: 1 } });

    const result = await updateManufacturerVendorType(db, 7, "both");

    expect(result.changes).toBe(1);
    expect(binds[0]).toEqual(["both", 7]);
    expect(prepared[0]).toContain("UPDATE manufacturers SET vendor_type");
    expect(prepared[0]).toContain("SELECT manufacturer_id FROM manufacturer_profiles WHERE id = ?");
  });

  it("reports changes: 0 when the profile does not exist", async () => {
    const { db } = makeDb({ runMeta: { changes: 0 } });
    const result = await updateManufacturerVendorType(db, 999, "battery");
    expect(result.changes).toBe(0);
  });
});
