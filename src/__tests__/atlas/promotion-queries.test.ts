/**
 * EBATT-315 Sprint 5 — tests for the append-only atlas_promotions audit-log
 * queries. Stateful FakeD1 models atlas_promotions as an array of rows (the
 * curation-queries FakeD1 shape). Writes route by sql.includes(); the two reads
 * are COUNT(DISTINCT ...) (first) and the WHERE atlas_product_id list (all).
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  insertPromotion,
  listPromotionsByProduct,
  promotedProductCountForManufacturer,
  type PromotionRow,
} from "@/lib/atlas/promotion-queries";

/** Bind order of the atlas_promotions INSERT (mirrors promotion-queries.ts). */
const PROMOTION_COLS = [
  "id", "atlas_product_id", "atlas_manufacturer_id", "battery_id", "promoted_by",
  "promoted_by_email", "promoted_at", "chemistry_mapped", "discharge_rows_copied",
  "documents_mirrored", "documents_linked", "stage_flip_result",
  "prior_values_json", "notes",
] as const;

class FakeD1 {
  promotions: PromotionRow[] = [];
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string,
  ) {}
  bind(...values: unknown[]): this {
    this.args = values;
    return this;
  }
  async first<T = unknown>(): Promise<T | null> {
    // Only promotedProductCountForManufacturer uses first(): COUNT(DISTINCT product).
    const mfrId = this.args[0] as string;
    const products = new Set(
      this.db.promotions
        .filter((r) => r.atlas_manufacturer_id === mfrId)
        .map((r) => r.atlas_product_id),
    );
    return { n: products.size } as unknown as T;
  }
  async all<T = unknown>(): Promise<{ results: T }> {
    // Only listPromotionsByProduct uses all(): WHERE atlas_product_id, ordered.
    const productId = this.args[0] as string;
    const rows = this.db.promotions
      .filter((r) => r.atlas_product_id === productId)
      .sort((a, b) => (a.promoted_at < b.promoted_at ? -1 : a.promoted_at > b.promoted_at ? 1 : a.id < b.id ? -1 : 1));
    return { results: rows as unknown as T };
  }
  async run(): Promise<{ success: boolean }> {
    const row = {} as Record<string, unknown>;
    PROMOTION_COLS.forEach((c, i) => (row[c] = this.args[i]));
    this.db.promotions.push(row as unknown as PromotionRow);
    return { success: true };
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

/** A full PromotionRow with sensible defaults; override any field per case. */
function makeRow(overrides: Partial<PromotionRow> = {}): PromotionRow {
  return {
    id: "promo-1",
    atlas_product_id: "prod-A",
    atlas_manufacturer_id: "mfr-1",
    battery_id: 42,
    promoted_by: "user-1",
    promoted_by_email: "u1@ebatt.ai",
    promoted_at: "2026-06-01T00:00:00.000Z",
    chemistry_mapped: "VRLA",
    discharge_rows_copied: 0,
    documents_mirrored: 0,
    documents_linked: 0,
    stage_flip_result: "flipped",
    prior_values_json: null,
    notes: null,
    ...overrides,
  };
}

describe("promotion-queries (EBATT-315 Sprint 5)", () => {
  it("case 1: two promotions of the SAME product append two rows (no dedup)", async () => {
    const db = new FakeD1();
    await insertPromotion(
      asDb(db),
      makeRow({ id: "promo-1", promoted_at: "2026-06-01T00:00:00.000Z" }),
    );
    await insertPromotion(
      asDb(db),
      makeRow({ id: "promo-2", promoted_at: "2026-06-02T00:00:00.000Z" }),
    );
    const rows = await listPromotionsByProduct(asDb(db), "prod-A");
    expect(rows.length).toBe(2);
    expect(rows.map((r) => r.id)).toEqual(["promo-1", "promo-2"]); // ordered by promoted_at
  });

  it("case 2: promotedProductCountForManufacturer counts DISTINCT products, not rows", async () => {
    const db = new FakeD1();
    await insertPromotion(asDb(db), makeRow({ id: "p1", atlas_product_id: "prod-A" }));
    await insertPromotion(asDb(db), makeRow({ id: "p2", atlas_product_id: "prod-A" }));
    await insertPromotion(asDb(db), makeRow({ id: "p3", atlas_product_id: "prod-B" }));
    expect(await promotedProductCountForManufacturer(asDb(db), "mfr-1")).toBe(2);
  });

  it("case 3: listPromotionsByProduct returns only the queried product's rows", async () => {
    const db = new FakeD1();
    await insertPromotion(asDb(db), makeRow({ id: "p1", atlas_product_id: "prod-A" }));
    await insertPromotion(asDb(db), makeRow({ id: "p2", atlas_product_id: "prod-B" }));
    const rows = await listPromotionsByProduct(asDb(db), "prod-A");
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe("p1");
    expect(rows.every((r) => r.atlas_product_id === "prod-A")).toBe(true);
  });

  it("case 4: nullable fields round-trip as null; the count columns keep their numeric values", async () => {
    const db = new FakeD1();
    await insertPromotion(
      asDb(db),
      makeRow({
        id: "p1",
        battery_id: null,
        stage_flip_result: null,
        prior_values_json: null,
        notes: null,
        discharge_rows_copied: 3,
        documents_mirrored: 5,
        documents_linked: 2,
      }),
    );
    const [row] = await listPromotionsByProduct(asDb(db), "prod-A");
    expect(row.battery_id).toBeNull();
    expect(row.stage_flip_result).toBeNull();
    expect(row.prior_values_json).toBeNull();
    expect(row.notes).toBeNull();
    expect(row.discharge_rows_copied).toBe(3);
    expect(row.documents_mirrored).toBe(5);
    expect(row.documents_linked).toBe(2);
  });
});
