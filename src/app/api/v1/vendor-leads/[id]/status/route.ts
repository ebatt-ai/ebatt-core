/**
 * PATCH /api/v1/vendor-leads/[id]/status — vendor lead status mutation
 * (EBATT-229b Sprint 2).
 *
 * Vendors transition a lead through its lifecycle: new → viewed → contacted
 * → converted/declined. The mutation is free (no credit cost), tenant-scoped
 * via `WHERE vendor_id = ?` in `updateLeadStatus`, and works on locked AND
 * unlocked leads (vendors can dismiss obvious-mismatch leads via Decline
 * without spending credit — spec §3.2 + §11 #3).
 *
 * Honest-404 design (spec §2.3 + §11 #4): cross-vendor mutation and missing
 * lead BOTH return 404 lead_not_found. This is intentionally asymmetric to
 * 229a's unlock route (which returns 403 for wrong_vendor) — UPDATE/RETURNING
 * cannot distinguish missing from cross-vendor without an extra SELECT, and
 * leaking lead-existence to malicious vendors is worse than the asymmetry.
 *
 * 'new' is excluded from the Zod enum per spec §4.3 — vendors cannot un-do
 * their work. Leads start as 'new' on insert and only move forward.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { updateLeadStatus } from "@/lib/vendor-listings/services-queries";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const updateStatusBodySchema = z.object({
  status: z.enum(["viewed", "contacted", "converted", "declined"]),
});

export async function PATCH(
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "invalid_status", { status: 422, requestId });
    }
    const parsed = updateStatusBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "invalid_status", { status: 422, requestId });
    }

    const row = await updateLeadStatus(
      env.DB,
      leadId,
      auth.context.manufacturerId,
      parsed.data.status,
    );
    if (!row) {
      return apiError("validation_error", "lead_not_found", { status: 404, requestId });
    }
    return apiSuccess({ lead: row }, { standard: "EBATT-229b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_lead_status_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
