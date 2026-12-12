/**
 * Offer writes (EBATT-689, MT-P2-S3; ADR-046 decisions 3 and 6; 02 I6, I8).
 * Search first, reuse a match, and only otherwise create a pending brand and product (SPEC S-1,
 * S-3, S-6, S-8). The brand, product and offer go in one db.batch, so a failed offer insert leaves
 * no orphan pending product. Every statement re-checks the actor in the same statement — the
 * `capability-guard.ts:3-7` rule, Operator amendment A6 — and a denied write no-ops, which
 * createOffer's read-back turns into a thrown error (fail closed, D-33/D-35).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { getOwnOffer } from "./offer-queries";
import type { OfferView } from "./offer-types";
import { findMatchingProduct, getProductById } from "./queries";
import { normalisedSql } from "./registry-writer";
import type { OfferInput } from "./schemas";
import type { ProductStatus, ProductViewer } from "./types";

export interface OfferCaller { orgId: string; userId: string }

export interface CreatedOffer {
  offer: OfferView;
  product: { id: string; status: ProductStatus };
  productCreated: boolean;
}

type BrandProductInput = Extract<OfferInput["product"], { brand: string }>;

/**
 * A6: owner/admin member, active C2 grant and active org, evaluated inside every write. Mirrors
 * ACTOR_GUARD (src/lib/dc-systems/publisher-queries.ts:33-36) with C2 in place of C1. The two
 * arguments are placeholder names ("?2"), never data.
 */
function actorGuardSql(user: string, org: string): string {
  return (
    `EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ${user} AND m.org_id = ${org} AND m.role IN ('owner','admin')) ` +
    `AND EXISTS (SELECT 1 FROM capability_grants g WHERE g.org_id = ${org} AND g.capability = 'C2' AND g.status = 'active') ` +
    `AND EXISTS (SELECT 1 FROM organisations o WHERE o.id = ${org} AND o.status = 'active')`
  );
}

/** S-8: one pending brand per normalised name; the deterministic id makes the insert idempotent. */
function pendingBrandStatement(db: D1Database, brand: string, caller: OfferCaller): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO brands (id, name, status) SELECT 'brd_n_' || ${normalisedSql("?1")}, trim(?1), 'pending' ` +
        `WHERE ${normalisedSql("?1")} <> '' ` +
        `AND NOT EXISTS (SELECT 1 FROM brands br WHERE ${normalisedSql("br.name")} = ${normalisedSql("?1")}) ` +
        `AND ${actorGuardSql("?2", "?3")} ON CONFLICT DO NOTHING`,
    )
    .bind(brand, caller.userId, caller.orgId);
}

/** S-1/S-3: org_private, owner = the offering org, T0, no spec pointer, status pending. */
function pendingProductStatement(
  db: D1Database, productId: string, caller: OfferCaller, product: BrandProductInput,
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, " +
        "visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation, status) SELECT " +
        `?1, (SELECT MIN(br.id) FROM brands br WHERE ${normalisedSql("br.name")} = ${normalisedSql("?2")}), ` +
        `?3, ${normalisedSql("?3")}, ?4, ?5, NULL, NULL, 'org_private', ?6, 'T0', NULL, NULL, NULL, 'pending' ` +
        `WHERE ${actorGuardSql("?7", "?6")} ON CONFLICT DO NOTHING`,
    )
    .bind(productId, product.brand, product.modelNumber, product.category, product.name, caller.orgId, caller.userId);
}

/** The manual offer: every §4.1 column except source_listing_id, which is NULL by construction. */
function offerStatement(
  db: D1Database, offerId: string, caller: OfferCaller, productId: string, input: OfferInput,
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO offers (id, org_id, product_id, own_sku, price_minor, currency, price_basis, moq, " +
        "valid_from, valid_until, stock_qty, stock_as_of, lead_time_days, territories_json, visibility, " +
        "incoterm, origin_country, status, source, source_listing_id, created_by_user_id) SELECT " +
        "?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 'active', 'manual', NULL, ?18 " +
        `WHERE ${actorGuardSql("?18", "?2")}`,
    )
    .bind(
      offerId, caller.orgId, productId,
      input.ownSku ?? null, input.priceMinor ?? null, input.currency, input.priceBasis, input.moq,
      input.validFrom ?? null, input.validUntil ?? null, input.stockQty ?? null, input.stockAsOf ?? null,
      input.leadTimeDays ?? null, input.territories ? JSON.stringify(input.territories) : null,
      input.visibility, input.incoterm, input.originCountry, caller.userId,
    );
}

type Resolution =
  | { productId: string; status: ProductStatus; statements: D1PreparedStatement[]; created: boolean }
  | null;

/** The product an offer attaches to, or null when a given id is not visible to the caller's org. */
async function resolveOfferProduct(
  db: D1Database, viewer: ProductViewer, caller: OfferCaller, product: OfferInput["product"],
): Promise<Resolution> {
  if ("id" in product) {
    const found = await getProductById(db, viewer, product.id);
    return found ? { productId: found.id, status: found.status, statements: [], created: false } : null;
  }
  const match = await findMatchingProduct(db, viewer, product);
  if (match) return { productId: match.id, status: match.status, statements: [], created: false };
  const productId = `prd_pend_${crypto.randomUUID()}`;
  return {
    productId, status: "pending", created: true,
    statements: [
      pendingBrandStatement(db, product.brand, caller),
      pendingProductStatement(db, productId, caller, product),
    ],
  };
}

/** null = a given product id the caller cannot see (Sprint 5 answers 404). */
export async function createOffer(
  db: D1Database, caller: OfferCaller, input: OfferInput,
): Promise<CreatedOffer | null> {
  const viewer: ProductViewer = { authenticated: true, orgId: caller.orgId };
  const target = await resolveOfferProduct(db, viewer, caller, input.product);
  if (!target) return null;
  const offerId = `ofr_${crypto.randomUUID()}`;
  await db.batch([...target.statements, offerStatement(db, offerId, caller, target.productId, input)]);
  const offer = await getOwnOffer(db, caller.orgId, offerId);
  if (!offer) throw new Error(`createOffer: offer ${offerId} not readable after insert`);
  return { offer, product: { id: target.productId, status: target.status }, productCreated: target.created };
}
