/**
 * EBATT-317 Sprint 5 — loaders for the promote-product route
 * (promotion-product-queries.ts). A recording fake D1 (no node:sqlite available)
 * captures the prepared SQL + binds and returns queued rows, so the tests pin the
 * target table, the WHERE columns, the bind order, and the result mapping (esp. the
 * cert LEFT JOIN alias `citation_source_url` and the existing-battery count
 * composition) rather than a full SQL engine.
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getAtlasProductForPromotion,
  getExistingCatalogBattery,
  getManufacturerForPromotion,
  getProductPromotionCerts,
} from "@/lib/atlas/promotion-product-queries";

interface Call {
  sql: string;
  binds: unknown[];
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private sql: string,
    private db: FakeDb,
  ) {}
  bind(...a: unknown[]): this {
    this.args = a;
    return this;
  }
  async first<T>(): Promise<T | null> {
    this.db.calls.push({ sql: this.sql, binds: this.args });
    return (this.db.firstQueue.shift() ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    this.db.calls.push({ sql: this.sql, binds: this.args });
    return { results: (this.db.allQueue.shift() ?? []) as T[] };
  }
}

class FakeDb {
  calls: Call[] = [];
  firstQueue: unknown[] = [];
  allQueue: unknown[][] = [];
  prepare(sql: string): FakeStatement {
    return new FakeStatement(sql, this);
  }
}

function makeDb(): { db: D1Database; fake: FakeDb } {
  const fake = new FakeDb();
  return { db: fake as unknown as D1Database, fake };
}

describe("promotion-product-queries", () => {
  it("getAtlasProductForPromotion selects the promotion superset and binds productId", async () => {
    const { db, fake } = makeDb();
    const row = { manufacturer_id: "atlas-m1", model_number: "SBS-190F" };
    fake.firstQueue.push(row);
    const res = await getAtlasProductForPromotion(db, "atlas-p1");
    expect(res).toBe(row);
    expect(fake.calls[0].sql).toContain("FROM atlas_products");
    expect(fake.calls[0].sql).toContain("source_url");
    expect(fake.calls[0].binds).toEqual(["atlas-p1"]);
  });

  it("getAtlasProductForPromotion returns null for an unknown product", async () => {
    const { db } = makeDb();
    expect(await getAtlasProductForPromotion(db, "nope")).toBeNull();
  });

  it("getManufacturerForPromotion selects stage + source-balance and returns null on miss", async () => {
    const { db, fake } = makeDb();
    expect(await getManufacturerForPromotion(db, "atlas-m1")).toBeNull();
    expect(fake.calls[0].sql).toContain("FROM atlas_manufacturers");
    expect(fake.calls[0].sql).toContain("source_balance_satisfied");
    expect(fake.calls[0].binds).toEqual(["atlas-m1"]);
  });

  it("getProductPromotionCerts LEFT JOINs citations and binds (manufacturerId, productId)", async () => {
    const { db, fake } = makeDb();
    const rows = [
      { certificate_id: "c1", product_id: null, citation_source_url: "https://x/cite.pdf" },
    ];
    fake.allQueue.push(rows);
    const res = await getProductPromotionCerts(db, "atlas-m1", "atlas-p1");
    expect(res).toEqual(rows);
    expect(fake.calls[0].sql).toContain("LEFT JOIN atlas_citations");
    expect(fake.calls[0].sql).toContain("citation_source_url");
    expect(fake.calls[0].sql).toContain("c.product_id IS NULL");
    expect(fake.calls[0].binds).toEqual(["atlas-m1", "atlas-p1"]);
  });

  it("getExistingCatalogBattery returns null and skips the count when no battery", async () => {
    const { db, fake } = makeDb();
    const res = await getExistingCatalogBattery(db, 7, "SBS-190F");
    expect(res).toBeNull();
    expect(fake.calls).toHaveLength(1); // only the SELECT * ran, no COUNT
    expect(fake.calls[0].sql).toContain("FROM batteries");
    expect(fake.calls[0].binds).toEqual([7, "SBS-190F"]);
  });

  it("getExistingCatalogBattery composes id + row + discharge_row_count", async () => {
    const { db, fake } = makeDb();
    const batteryRow = { id: 42, model_name: "SBS-190F", chemistry: "LiFePO4" };
    fake.firstQueue.push(batteryRow, { n: 3 });
    const res = await getExistingCatalogBattery(db, 7, "SBS-190F");
    expect(res).toEqual({ id: 42, row: batteryRow, discharge_row_count: 3 });
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].sql).toContain("COUNT(*)");
    expect(fake.calls[1].sql).toContain("FROM discharge_rates");
    expect(fake.calls[1].binds).toEqual([42]);
  });
});
