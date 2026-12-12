/**
 * The buyer identity a manufacturer may see (EBATT-866, programme buyer-identity-loi-2026-12 P01).
 *
 * Reads the snapshot stored on quote_requests at submit. It never reads users.email, users.id,
 * organisations.name or the personal organisation: a legacy row returns null/null and the caller
 * renders "Name not given". The caller must already have authorised `rfqId`; this module performs
 * no authorisation of its own.
 */
import type { D1Database } from "@/lib/cloudflare-types";

export interface PublicBuyerIdentity {
  buyerName: string | null;
  buyerCompany: string | null;
}

interface BuyerIdentityRow {
  buyer_name: string | null;
  buyer_company: string | null;
}

const BUYER_IDENTITY_SQL = `SELECT buyer_name, buyer_company FROM quote_requests WHERE id = ?1`;

/** The stored snapshot, or null/null for a legacy row. Errors propagate to the caller. */
export async function readPublicBuyerIdentity(
  db: D1Database,
  rfqId: string,
): Promise<PublicBuyerIdentity> {
  const row = await db
    .prepare(BUYER_IDENTITY_SQL)
    .bind(rfqId)
    .first<BuyerIdentityRow>();
  return {
    buyerName: row?.buyer_name ?? null,
    buyerCompany: row?.buyer_company ?? null,
  };
}
