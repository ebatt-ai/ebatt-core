/**
 * EBATT-316 Sprint 4 — test harness for the review readiness/promotion enrichment.
 * A hand-rolled D1Database fake (prepare/bind/all/first/run + asDb) modeling the
 * atlas_manufacturers/products/curation/discharge-rate/promotion tables, routing
 * by SQL fingerprint so the enrich runs the REAL getCuration /
 * getProductDischargeRates / listPromotionsByProduct primitives against seeded
 * data. NOT a *.test.ts file, so vitest does not collect it as a test module.
 */
import type { D1Database } from "@/lib/cloudflare-types";

export interface MfrRow {
  manufacturer_id: string;
  name: string;
  country: string | null;
  region: string | null;
  atlas_stage: string;
  source_balance_satisfied: number;
  created_at: string;
}
export interface ProductRow {
  manufacturer_id: string;
  product_id: string;
  model_number: string;
  chemistry: string;
  application_type: string | null;
  voltage_nominal: number | null;
  capacity_ah: number | null;
  form_factor: string | null;
}
/** Raw atlas_product_curation row as D1 stores it (0/1 int, NULL numerics). */
export interface RawCurationRow {
  atlas_product_id: string;
  cell_count: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  weight_kg: number | null;
  design_life_years: number | null;
  product_range: string | null;
  corrected_nominal_voltage: number | null;
  corrected_capacity_ah: number | null;
  chemistry_mapped: string | null;
  chemistry_confirmed: number;
  notes: string | null;
  updated_by: string;
  updated_at: string;
}
export interface PromotionSeed {
  id: string;
  atlas_product_id: string;
  atlas_manufacturer_id: string;
  promoted_at: string;
}

/** The seven columns the detail products SELECT projects (no manufacturer_id). */
function projectProduct(p: ProductRow) {
  return {
    product_id: p.product_id,
    model_number: p.model_number,
    chemistry: p.chemistry,
    application_type: p.application_type,
    voltage_nominal: p.voltage_nominal,
    capacity_ah: p.capacity_ah,
    form_factor: p.form_factor,
  };
}

export class FakeD1 {
  manufacturers: MfrRow[] = [];
  products: ProductRow[] = [];
  curations: RawCurationRow[] = [];
  dischargeRates: Array<{ atlas_product_id: string }> = [];
  promotions: PromotionSeed[] = [];

  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }
  matching(stage: string, like: string | null): MfrRow[] {
    const needle = like ? like.replace(/%/g, "").toLowerCase() : null;
    return this.manufacturers
      .filter((m) => m.atlas_stage === stage)
      .filter((m) => needle === null || m.name.toLowerCase().includes(needle))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  promotedCount(mfrId: string): number {
    return new Set(
      this.promotions
        .filter((p) => p.atlas_manufacturer_id === mfrId)
        .map((p) => p.atlas_product_id),
    ).size;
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

  async all<T = unknown>(): Promise<{ results: T[] }> {
    const { sql, args, db } = this;
    if (sql.includes("LIMIT ?3 OFFSET ?4")) {
      const [stage, like, pageSize, offset] = args as [
        string,
        string | null,
        number,
        number,
      ];
      const rows = db
        .matching(stage, like)
        .slice(offset, offset + pageSize)
        .map((m) => ({
          ...m,
          product_count: db.products.filter(
            (p) => p.manufacturer_id === m.manufacturer_id,
          ).length,
          certificate_count: 0,
          promoted_product_count: db.promotedCount(m.manufacturer_id),
        }));
      return { results: rows as unknown as T[] };
    }
    if (sql.includes("FROM atlas_products WHERE manufacturer_id")) {
      const [mfrId] = args as [string];
      const rows = db.products
        .filter((p) => p.manufacturer_id === mfrId)
        .sort((a, b) => a.model_number.localeCompare(b.model_number))
        .map(projectProduct);
      return { results: rows as unknown as T[] };
    }
    if (sql.includes("FROM atlas_certificates"))
      return { results: [] as unknown as T[] };
    if (sql.includes("FROM atlas_product_discharge_rates")) {
      const [pid] = args as [string];
      const rows = db.dischargeRates.filter((r) => r.atlas_product_id === pid);
      return { results: rows as unknown as T[] };
    }
    if (sql.includes("FROM atlas_promotions")) {
      const [pid] = args as [string];
      const rows = db.promotions
        .filter((p) => p.atlas_product_id === pid)
        .sort(
          (a, b) =>
            a.promoted_at.localeCompare(b.promoted_at) ||
            a.id.localeCompare(b.id),
        );
      return { results: rows as unknown as T[] };
    }
    throw new Error(`FakeD1.all: unrouted SQL: ${sql.slice(0, 60)}`);
  }

  async first<T = unknown>(): Promise<T | null> {
    const { sql, args, db } = this;
    if (sql.includes("COUNT(*) AS n")) {
      const [stage, like] = args as [string, string | null];
      return { n: db.matching(stage, like).length } as unknown as T;
    }
    if (sql.includes("cur.tier AS manufacturer_tier")) {
      const [mfrId] = args as [string];
      const m = db.manufacturers.find((x) => x.manufacturer_id === mfrId);
      return m ? ({ ...m, manufacturer_tier: null } as unknown as T) : null;
    }
    if (sql.includes("FROM atlas_product_curation")) {
      const [pid] = args as [string];
      return (db.curations.find((c) => c.atlas_product_id === pid) ??
        null) as unknown as T | null;
    }
    if (sql.includes("FROM atlas_review_decisions")) return null; // none seeded
    throw new Error(`FakeD1.first: unrouted SQL: ${sql.slice(0, 60)}`);
  }

  async run(): Promise<{ success: boolean }> {
    return { success: true };
  }
}

export function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}
export function mfr(id: string, name = id): MfrRow {
  return {
    manufacturer_id: id,
    name,
    country: "DE",
    region: "EU",
    atlas_stage: "under_review",
    source_balance_satisfied: 1,
    created_at: "2026-07-01T00:00:00.000Z",
  };
}
export function product(
  manufacturer_id: string,
  product_id: string,
  model_number: string,
  chemistry: string,
  extra: Partial<ProductRow> = {},
): ProductRow {
  return {
    manufacturer_id,
    product_id,
    model_number,
    chemistry,
    application_type: null,
    voltage_nominal: null,
    capacity_ah: null,
    form_factor: null,
    ...extra,
  };
}
export function promo(
  id: string,
  atlas_product_id: string,
  atlas_manufacturer_id: string,
  promoted_at: string,
): PromotionSeed {
  return { id, atlas_product_id, atlas_manufacturer_id, promoted_at };
}
