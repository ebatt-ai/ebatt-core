/**
 * POST /api/v1/vendor-leads/[id]/unlock — manufacturer-auth lead unlock
 * (EBATT-229a Sprint 2).
 *
 * Vendor spends `CREDIT_COSTS.vendor_lead_unlock` credits to reveal a lead's
 * `contact_details_json`. The atomic 5-step credit-debit + UPDATE flow lives
 * in `unlockVendorLead`; this route just maps the discriminated UnlockResult
 * to HTTP status codes per spec §4.2:
 *
 *   ok                    → 200 { lead, creditsRemaining }
 *   lead_not_found        → 404
 *   wrong_vendor          → 403
 *   already_unlocked      → 409 { lead, creditsRemaining }  (re-SELECT for UI re-render)
 *   insufficient_credits  → 402
 *
 * The 409 branch returns the existing unlocked lead row plus the vendor's
 * current credit balance so the inbox UI can re-render in case the user
 * double-clicked or raced themselves with an open tab. Sprint 1 only signals
 * the reason from `unlockVendorLead`; this route does the auxiliary SELECTs.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { unlockVendorLead } from "@/lib/vendor-listings/leads-write-queries";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import type { D1Database } from "@/lib/cloudflare-types";
import type { VendorLeadRow } from "@/lib/vendor-listings/types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

async function getVendorCreditsRemaining(
  db: D1Database,
  manufacturerId: number,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(credits_remaining), 0) AS total
         FROM credits
        WHERE user_id = ?
          AND (expires = FALSE OR expiry_date > datetime('now'))`,
    )
    .bind(String(manufacturerId))
    .first<{ total: number }>();
  return row?.total ?? 0;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id: leadId } = await params;
    const env = getCloudflareEnv<Env>();
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const result = await unlockVendorLead(env.DB, env, leadId, auth.context.manufacturerId);
    if (result.ok) {
      return apiSuccess(
        { lead: result.lead, creditsRemaining: result.creditsRemaining },
        { standard: "EBATT-229a", requestId },
      );
    }
    switch (result.reason) {
      case "lead_not_found":
        return apiError("validation_error", "lead_not_found", { status: 404, requestId });
      case "wrong_vendor":
        return apiError("authorization_error", "wrong_vendor", { status: 403, requestId });
      case "insufficient_credits":
        return apiError("validation_error", "insufficient_credits", { status: 402, requestId });
      case "already_unlocked": {
        const existing = await env.DB
          .prepare(`SELECT * FROM vendor_leads WHERE id = ?`)
          .bind(leadId)
          .first<VendorLeadRow>();
        const creditsRemaining = await getVendorCreditsRemaining(env.DB, auth.context.manufacturerId);
        return apiSuccess(
          { lead: existing, creditsRemaining, alreadyUnlocked: true },
          { standard: "EBATT-229a", requestId, status: 409 },
        );
      }
    }
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_lead_unlock_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
