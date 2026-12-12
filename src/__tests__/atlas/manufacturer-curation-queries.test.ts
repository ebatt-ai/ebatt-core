/**
 * EBATT-241 Sprint 1 — tests for the manufacturer-tier curation queries.
 *
 * Uses a hand-rolled D1Database fake (mirrors the kb-confidence-inputs-queries
 * test harness shape: prepare/bind/first/run + asDb). Unlike that read-only
 * harness, this fake models write state — an INSERT ... ON CONFLICT(manufacturer_id)
 * DO UPDATE upsert over a row Map — so the set->get round-trip, upsert-overwrite,
 * and clear (tier=null, row persists) cases exercise real conflict semantics:
 * created_at is preserved on update; updated_at advances. Fake timers make the
 * updated_at change deterministic.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getManufacturerCuration,
  setManufacturerTier,
} from "@/lib/atlas/manufacturer-curation-queries";

interface CurationRow {
  manufacturer_id: string;
  tier: number | null;
  tier_set_by: string | null;
  tier_rationale: string | null;
  created_at: string;
  updated_at: string;
}

/** Minimal D1 fake that models the curation table's INSERT/upsert + SELECT. */
class FakeD1 {
  rows = new Map<string, CurationRow>();

  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string,
  ) {}

  bind(...values: unknown[]) {
    this.args = values;
    return this;
  }

  async first<T = unknown>(): Promise<T | null> {
    // SELECT ... WHERE manufacturer_id = ?
    const id = this.args[0] as string;
    const row = this.db.rows.get(id);
    if (!row) return null;
    const { manufacturer_id, tier, tier_set_by, tier_rationale, updated_at } =
      row;
    return {
      manufacturer_id,
      tier,
      tier_set_by,
      tier_rationale,
      updated_at,
    } as unknown as T;
  }

  async run(): Promise<{ success: boolean }> {
    // INSERT INTO atlas_manufacturer_curation (...) VALUES (?,?,?,?,?,?)
    //   ON CONFLICT(manufacturer_id) DO UPDATE SET tier/tier_set_by/
    //   tier_rationale/updated_at = excluded.*  (created_at preserved)
    const [
      manufacturer_id,
      tier,
      tier_set_by,
      tier_rationale,
      created_at,
      updated_at,
    ] = this.args as [
      string,
      number | null,
      string | null,
      string | null,
      string,
      string,
    ];
    const existing = this.db.rows.get(manufacturer_id);
    if (existing) {
      this.db.rows.set(manufacturer_id, {
        ...existing,
        tier,
        tier_set_by,
        tier_rationale,
        updated_at,
      });
    } else {
      this.db.rows.set(manufacturer_id, {
        manufacturer_id,
        tier,
        tier_set_by,
        tier_rationale,
        created_at,
        updated_at,
      });
    }
    return { success: true };
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

describe("manufacturer-curation-queries (EBATT-241 Sprint 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("case 1: inserts a tier row and reads it back via getManufacturerCuration", async () => {
    const db = new FakeD1();
    await setManufacturerTier(asDb(db), "mfr-1", 1, {
      setBy: "admin-1",
      rationale: "Founding allowlist — established Tier-1 brand",
    });

    const row = await getManufacturerCuration(asDb(db), "mfr-1");
    expect(row).not.toBeNull();
    expect(row?.manufacturer_id).toBe("mfr-1");
    expect(row?.tier).toBe(1);
    expect(row?.tier_set_by).toBe("admin-1");
    expect(row?.tier_rationale).toBe(
      "Founding allowlist — established Tier-1 brand",
    );
    expect(row?.updated_at).toBe("2026-06-01T00:00:00.000Z");
  });

  it("case 2: upserts (overwrites) tier + rationale + updated_at on a second setManufacturerTier", async () => {
    const db = new FakeD1();
    await setManufacturerTier(asDb(db), "mfr-1", 1, {
      setBy: "admin-1",
      rationale: "initial",
    });
    const first = await getManufacturerCuration(asDb(db), "mfr-1");

    vi.setSystemTime(new Date("2026-06-02T12:00:00.000Z"));
    await setManufacturerTier(asDb(db), "mfr-1", 3, {
      setBy: "admin-2",
      rationale: "downgraded after audit",
    });
    const second = await getManufacturerCuration(asDb(db), "mfr-1");

    // Single row overwritten in place, not duplicated.
    expect(db.rows.size).toBe(1);
    expect(second?.tier).toBe(3);
    expect(second?.tier_set_by).toBe("admin-2");
    expect(second?.tier_rationale).toBe("downgraded after audit");
    // updated_at advanced; created_at preserved from the first write.
    expect(second?.updated_at).toBe("2026-06-02T12:00:00.000Z");
    expect(second?.updated_at).not.toBe(first?.updated_at);
    expect(db.rows.get("mfr-1")?.created_at).toBe("2026-06-01T00:00:00.000Z");
  });

  it("case 3: clears the tier when setManufacturerTier(..., null, ...) is called (row persists, tier=null)", async () => {
    const db = new FakeD1();
    await setManufacturerTier(asDb(db), "mfr-1", 2, { setBy: "admin-1" });

    await setManufacturerTier(asDb(db), "mfr-1", null, {
      setBy: "admin-1",
      rationale: "cleared — relisting under review",
    });

    const row = await getManufacturerCuration(asDb(db), "mfr-1");
    expect(row).not.toBeNull(); // row persists, not deleted
    expect(row?.tier).toBeNull();
    expect(row?.tier_rationale).toBe("cleared — relisting under review");
    expect(db.rows.size).toBe(1);
  });

  it("case 4: returns null from getManufacturerCuration for a manufacturer with no curation row", async () => {
    const db = new FakeD1();
    const row = await getManufacturerCuration(asDb(db), "does-not-exist");
    expect(row).toBeNull();
  });
});
