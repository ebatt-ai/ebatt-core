/**
 * EBATT-316 Sprint 4 — per-product readiness/promotion enrichment for the Atlas
 * review detail surface. Extracted from review-queries.ts (F-3) to keep that
 * module under the 300-line gate and getManufacturerReviewDetail under the
 * 50-line function gate. Adds ZERO new SQL: it reuses the shipped, tested
 * EBATT-315/316 primitives (getCuration + getProductDischargeRates +
 * listPromotionsByProduct + deriveReadiness) so per-product readiness here is
 * provably identical to what the curation route returns for the same product.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { AtlasReviewDetail } from "./review-types";
import { getCuration, getProductDischargeRates } from "./curation-queries";
import { listPromotionsByProduct } from "./promotion-queries";
import { deriveReadiness } from "./promotion-readiness";

/**
 * The raw atlas_products columns the review-detail SELECT projects, before
 * readiness enrichment. Kept as an explicit row type (NOT the enriched element)
 * so tsc genuinely forces the enrich step to populate readiness/promoted/
 * last_promoted_at — a plain `.all<Enriched>()` cast would leave tsc green while
 * those fields were absent at runtime.
 */
export interface RawReviewProduct {
  product_id: string;
  model_number: string;
  chemistry: string;
  application_type: string | null;
  voltage_nominal: number | null;
  capacity_ah: number | null;
  form_factor: string | null;
  // EBATT-318 Sprint 3: atlas product provenance URL — feeds hasProductDatasheet
  // in the documents picker (the datasheet row is offered only when non-null).
  source_url: string | null;
}

type EnrichedReviewProduct = AtlasReviewDetail["products"][number];

/**
 * Enrich each raw review product with promotion-readiness + promotion state.
 * Fan-out is concurrent (Promise.all over products, and over the three
 * per-product primitives) and fully awaited before returning, so a rejecting
 * sub-query propagates to the route's catch rather than escaping unhandled.
 * O(products) with indexed lookups; manufacturers under review carry few products.
 */
export async function enrichReviewProducts(
  db: D1Database,
  products: RawReviewProduct[],
): Promise<EnrichedReviewProduct[]> {
  return Promise.all(
    products.map(async (p) => {
      const [curation, rates, promotions] = await Promise.all([
        getCuration(db, p.product_id),
        getProductDischargeRates(db, p.product_id),
        listPromotionsByProduct(db, p.product_id),
      ]);
      const readiness = deriveReadiness(
        {
          chemistry: p.chemistry,
          voltage_nominal: p.voltage_nominal,
          capacity_ah: p.capacity_ah,
          model_number: p.model_number,
        },
        curation,
        rates,
      );
      // listPromotionsByProduct orders ascending (promoted_at, id): last is newest.
      return {
        ...p,
        readiness,
        promoted: promotions.length > 0,
        last_promoted_at:
          promotions.length > 0
            ? promotions[promotions.length - 1].promoted_at
            : null,
      };
    }),
  );
}
