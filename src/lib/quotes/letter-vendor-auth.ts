/**
 * EBATT-874 Sprint 3 — who may read the letter and agree to clause 7.
 *
 * Authentication runs before any letter read (operator amendment 5): an anonymous caller always
 * gets 401, so it can never tell a quote with a letter from one without. Every authenticated
 * refusal is 404 "Not found"; this module never returns 403 — the agree route maps `canAgree`
 * false to 403, because the release is a legal act, not a read.
 */
import type { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { getManufacturerRfqById } from "./manufacturer-queries";
import { getQuoteViewForActor } from "./quote-view";
import { QUOTE_WRITE_ROLES } from "./quote-types";
import { getLetterByQuote } from "./letter-store";
import { resolveVendorForQuote, type VendorRef } from "./letter-release";

export interface VendorPrincipal {
  vendor: VendorRef;
  canAgree: boolean;
}

export type VendorAuthOutcome =
  | { ok: true; principal: VendorPrincipal }
  | { ok: false; status: 401 | 404; error: string };

/** The only message an authenticated refusal may return: it never mentions a letter. */
const NOT_FOUND = "Not found";

/**
 * Authenticate the vendor for a quote id (`q_` seller or legacy manufacturer) and prove they are
 * the accepted winner of a quote that has a letter. The caller already has `quoteId`; this
 * function is the sole 401/404 split and returns no buyer information.
 */
export async function authenticateVendorForLetter(
  request: NextRequest,
  env: { DB: D1Database },
  quoteId: string,
): Promise<VendorAuthOutcome> {
  if (quoteId.startsWith("q_")) {
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return { ok: false, status: 401, error: auth.error };
    const actor = auth.context.actor;
    const view = await getQuoteViewForActor(env.DB, quoteId, actor);
    if (view === null || view.viewer !== "seller" || view.status !== "accepted") {
      return { ok: false, status: 404, error: NOT_FOUND };
    }
    if ((await getLetterByQuote(env.DB, quoteId)) === null) {
      return { ok: false, status: 404, error: NOT_FOUND };
    }
    return {
      ok: true,
      principal: {
        vendor: { kind: "org", ref: view.sellerOrgId, orgId: view.sellerOrgId },
        canAgree: (QUOTE_WRITE_ROLES as readonly string[]).includes(
          actor?.membershipRole ?? "",
        ),
      },
    };
  }

  const auth = await authenticateManufacturerRequest(request, env);
  if (!auth.success) return { ok: false, status: 401, error: auth.error };
  const manufacturerId = auth.context.manufacturerId;
  if ((await getManufacturerRfqById(env.DB, quoteId, manufacturerId)) === null) {
    return { ok: false, status: 404, error: NOT_FOUND };
  }
  const winner = await resolveVendorForQuote(env.DB, quoteId);
  if (
    !winner.ok ||
    winner.vendor.kind !== "manufacturer" ||
    winner.vendor.ref !== String(manufacturerId)
  ) {
    return { ok: false, status: 404, error: NOT_FOUND };
  }
  if ((await getLetterByQuote(env.DB, quoteId)) === null) {
    return { ok: false, status: 404, error: NOT_FOUND };
  }
  return {
    ok: true,
    principal: {
      vendor: { kind: "manufacturer", ref: String(manufacturerId), orgId: winner.vendor.orgId },
      canAgree: auth.context.role !== "viewer",
    },
  };
}
