/**
 * EBATT-316 Sprint 4 — tests for the readiness/promotion enrichment added to the
 * Atlas review list + detail queries. The FakeD1 harness (which routes the real
 * getCuration/getProductDischargeRates/listPromotionsByProduct primitives by SQL
 * fingerprint) lives in ./review-queries-readiness.harness. Readiness is asserted
 * against deriveReadiness on the same inputs (single source of truth).
 * Deterministic (fixed ids/timestamps); the DB is mocked (the query module is the
 * unit under test).
 */
import { describe, it, expect } from "vitest";
import {
  listManufacturersForReview,
  getManufacturerReviewDetail,
} from "@/lib/atlas/review-queries";
import { deriveReadiness } from "@/lib/atlas/promotion-readiness";
import type {
  AtlasProductSpecSource,
  ProductReadiness,
} from "@/lib/atlas/promotion-readiness";
import type {
  CurationRow,
  ProductDischargeRate,
} from "@/lib/atlas/curation-schemas";
import { FakeD1, asDb, mfr, product, promo } from "./review-queries-readiness.harness";

describe("review-queries readiness enrichment (EBATT-316 Sprint 4)", () => {
  it("case 1: counts promoted products distinctly (two promotions of one product → count 1)", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-a", "Hoppecke"));
    db.products.push(product("mfr-a", "P1", "M-1", "vrla"));
    // Same product promoted twice → distinct count is 1, not 2.
    db.promotions.push(
      promo("prom-1", "P1", "mfr-a", "2026-07-05T00:00:00.000Z"),
      promo("prom-2", "P1", "mfr-a", "2026-07-08T00:00:00.000Z"),
    );

    const { items, total } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      undefined,
      1,
      20,
    );
    expect(total).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0].promoted_product_count).toBe(1);
    expect(items[0].product_count).toBe(1);
  });

  it("case 2: per-product readiness matches deriveReadiness on the same inputs, plus promoted/last_promoted_at", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-a", "Hoppecke"));
    db.products.push(
      product("mfr-a", "P1", "M-1", "vrla", {
        application_type: "stationary",
        voltage_nominal: 12,
        capacity_ah: 100,
        form_factor: "cabinet",
      }),
      product("mfr-a", "P2", "M-2", "lead_acid"),
    );
    // P1 curated (full specs + chemistry confirmed) + 2 discharge rows + promoted twice.
    db.curations.push({
      atlas_product_id: "P1",
      cell_count: 6,
      length_mm: 500,
      width_mm: 200,
      height_mm: 300,
      weight_kg: null,
      design_life_years: null,
      product_range: null,
      corrected_nominal_voltage: null,
      corrected_capacity_ah: null,
      chemistry_mapped: "VRLA",
      chemistry_confirmed: 1,
      notes: null,
      updated_by: "rev-1",
      updated_at: "2026-07-01T00:00:00.000Z",
    });
    db.dischargeRates.push(
      { atlas_product_id: "P1" },
      { atlas_product_id: "P1" },
    );
    db.promotions.push(
      promo("prom-1", "P1", "mfr-a", "2026-07-05T00:00:00.000Z"),
      promo("prom-2", "P1", "mfr-a", "2026-07-08T00:00:00.000Z"),
    );

    const detail = await getManufacturerReviewDetail(asDb(db), "mfr-a");
    expect(detail).not.toBeNull();
    const products = detail!.products;
    expect(products.map((p) => p.product_id)).toEqual(["P1", "P2"]);

    // P1: readiness identical to deriveReadiness on the mapped inputs.
    const p1Spec: AtlasProductSpecSource = {
      chemistry: "vrla",
      voltage_nominal: 12,
      capacity_ah: 100,
      model_number: "M-1",
    };
    const p1Curation: CurationRow = {
      atlas_product_id: "P1",
      cell_count: 6,
      length_mm: 500,
      width_mm: 200,
      height_mm: 300,
      chemistry_mapped: "VRLA",
      chemistry_confirmed: true,
      updated_by: "rev-1",
      updated_at: "2026-07-01T00:00:00.000Z",
    };
    // EBATT-490 Sprint 2 — the ROW COUNT is what this assertion turns on. The
    // FakeD1 harness stores rate rows as `{ atlas_product_id }` only, with no
    // `duration_minutes` (review-queries-readiness.harness.ts:72, :137-140), so
    // these durations must stay away from 480: a 480-minute row here would make
    // the expected object disagree with the route path once a 480-anchor fact is
    // derived from the array, silently breaking the identity assertion below.
    const p1Rates: ProductDischargeRate[] = [
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 60 },
    ];
    const expectedP1: ProductReadiness = deriveReadiness(
      p1Spec,
      p1Curation,
      p1Rates,
    );
    expect(products[0].readiness).toEqual(expectedP1);
    expect(expectedP1.specs_complete).toBe(true);
    expect(expectedP1.chemistry_status).toBe("confirmed");
    expect(expectedP1.discharge_row_count).toBe(2);
    expect(products[0].promoted).toBe(true);
    // listPromotionsByProduct orders ascending → last_promoted_at is the newest.
    expect(products[0].last_promoted_at).toBe("2026-07-08T00:00:00.000Z");

    // P2: uncurated → readiness identical to deriveReadiness(null, 0).
    const p2Spec: AtlasProductSpecSource = {
      chemistry: "lead_acid",
      voltage_nominal: null,
      capacity_ah: null,
      model_number: "M-2",
    };
    const expectedP2: ProductReadiness = deriveReadiness(p2Spec, null, []);
    expect(products[1].readiness).toEqual(expectedP2);
    expect(expectedP2.specs_complete).toBe(false);
    expect(products[1].promoted).toBe(false);
    expect(products[1].last_promoted_at).toBeNull();
  });

  it("case 3: existing product/list fields byte-identical for a fixture with no curation/no promotions (R9)", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-c", "EnerSys"));
    // Null voltage/capacity + no curation → all six batteries NOT NULL columns
    // are unresolvable, so missing_fields lists all six (spec test case 3).
    db.products.push(
      product("mfr-c", "P3", "M-3", "nickel_cadmium", {
        application_type: "telecom",
        form_factor: "rack",
      }),
    );

    const { items } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      undefined,
      1,
      20,
    );
    expect(items).toHaveLength(1);
    expect(items[0].manufacturer_id).toBe("mfr-c");
    expect(items[0].product_count).toBe(1);
    expect(items[0].promoted_product_count).toBe(0);

    const detail = await getManufacturerReviewDetail(asDb(db), "mfr-c");
    const p = detail!.products[0];
    // Seven existing product fields unchanged.
    expect(p.product_id).toBe("P3");
    expect(p.model_number).toBe("M-3");
    expect(p.chemistry).toBe("nickel_cadmium");
    expect(p.application_type).toBe("telecom");
    expect(p.voltage_nominal).toBeNull();
    expect(p.capacity_ah).toBeNull();
    expect(p.form_factor).toBe("rack");
    // Appended fields for an uncurated, never-promoted product.
    expect(p.readiness.specs_complete).toBe(false);
    expect(p.readiness.missing_fields).toEqual([
      "nominal_voltage",
      "nominal_capacity_ah",
      "cell_count",
      "length_mm",
      "width_mm",
      "height_mm",
    ]);
    expect(p.readiness.discharge_row_count).toBe(0);
    expect(p.promoted).toBe(false);
    expect(p.last_promoted_at).toBeNull();
  });
});
