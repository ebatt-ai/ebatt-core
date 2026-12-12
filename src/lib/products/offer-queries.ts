/**
 * Offer reads (EBATT-689; ADR-046 decision 3). `offers` is org-owned (ADR-049; SPEC S-9): every literal
 * names o.org_id. Other orgs see only an active, in-validity, public or on_request offer of an identified
 * org (S-4, S-5, S-11; A1, A2); the caller's own org sees all of its offers.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { getProductById } from "./queries";
import { toOfferView, type OfferRow, type OfferView } from "./offer-types";
import type { ProductView, ProductViewer } from "./types";

const OFFER_COLUMNS = `o.id, o.org_id, og.name AS org_name, o.product_id, o.own_sku, o.price_minor, o.currency,
  o.price_basis, o.moq, o.valid_from, o.valid_until, o.stock_qty, o.stock_as_of, o.lead_time_days,
  o.territories_json, o.visibility, o.status, o.source, o.incoterm, o.origin_country`;

const PRODUCT_OFFERS_SQL = `SELECT ${OFFER_COLUMNS} FROM offers o LEFT JOIN organisations og ON og.id = o.org_id
  WHERE o.product_id = ? AND (o.org_id = ? OR (o.org_id IS NOT NULL AND o.status = 'active'
    AND o.visibility IN ('public', 'on_request')
    AND (o.valid_from IS NULL OR datetime(o.valid_from) <= datetime('now'))
    AND (o.valid_until IS NULL OR datetime(o.valid_until) > datetime('now'))
    AND (o.source_listing_id IS NULL OR EXISTS (SELECT 1 FROM vendor_listings vl
          WHERE vl.id = o.source_listing_id AND vl.deleted_at IS NULL AND vl.status = 'active'
            AND vl.available = 1 AND datetime(vl.updated_at, 'unixepoch') = o.updated_at))))
  ORDER BY o.created_at, o.id`;

const OWN_OFFER_SQL = `SELECT ${OFFER_COLUMNS} FROM offers o LEFT JOIN organisations og ON og.id = o.org_id
  WHERE o.id = ? AND o.org_id = ?`;

function mapOffers(rows: OfferRow[], viewerOrgId: string | null): OfferView[] {
  const views: OfferView[] = [];
  for (const row of rows) {
    const view = toOfferView(row, viewerOrgId);
    if (view) views.push(view);
    else console.warn(JSON.stringify({ event: "offer_unmappable", id: row.id }));
  }
  return views;
}

/** The product and its offers for `viewer`, or null when the product is absent or invisible. */
export async function listOffersForProduct(
  db: D1Database, viewer: ProductViewer, productId: string,
): Promise<{ product: ProductView; offers: OfferView[] } | null> {
  const product = await getProductById(db, viewer, productId);
  if (!product) return null;
  const { results } = await db.prepare(PRODUCT_OFFERS_SQL).bind(productId, viewer.orgId).all<OfferRow>();
  return { product, offers: mapOffers(results ?? [], viewer.orgId) };
}

/** One offer of `orgId`, read back after a write so the response renders stored state (Claim ↔ Effect). */
export async function getOwnOffer(db: D1Database, orgId: string, offerId: string): Promise<OfferView | null> {
  const row = await db.prepare(OWN_OFFER_SQL).bind(offerId, orgId).first<OfferRow>();
  return row ? (mapOffers([row], orgId)[0] ?? null) : null;
}
