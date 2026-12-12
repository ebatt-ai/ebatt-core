/**
 * POST /api/v1/vendor-leads — anon-allowed lead creation (EBATT-229a Sprint 2).
 *
 * The end-user (calculator visitor) submits a quote request via the
 * <GetQuoteModal> form. Auth is optional: if a valid `ebatt_session` cookie
 * (or API key) is present, `vendor_leads.user_id` is populated from the auth
 * context; if not, the row is anonymous (`user_id IS NULL`).
 *
 * Anti-abuse: 3 requests/minute/IP rolling window (anon spam defence). The
 * rate-limit check runs BEFORE Zod validation + vendor-existence check so a
 * flood can be shed cheaply without touching D1. `recordHit` only fires on
 * the admitted path, so denied requests don't count toward their own bucket.
 *
 * Spec: docs/agent-comms/EBATT-229a/SPEC.md §4.2, §5 (Sprint 2 row 1).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequestAllowAnon, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
import { insertVendorLead } from "@/lib/vendor-listings/leads-write-queries";
import { siteVendorScope } from "@/lib/quotes/site-vendor-scope";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

const RATE_MAX = 3;
const RATE_WINDOW_MS = 60_000;

const createLeadBodySchema = z.object({
  vendorId: z.number().int().positive(),
  triggerType: z.enum(["calculator_match", "quote_request", "ai_inquiry"]),
  systemSpec: z.record(z.string(), z.unknown()),
  locationSummary: z.record(z.string(), z.unknown()),
  contactDetails: z.object({
    name: z.string().min(1).max(200),
    email: z.string().email().max(254),
    phone: z.string().max(40).optional(),
    message: z.string().max(500).optional(),
  }).passthrough(),
  contactPreference: z.enum(["email", "phone", "either"]).optional(),
});

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = getCloudflareEnv<Env>();
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    // Auth (anon-allowed). Hard failures (CORS 403, API-key 429) propagate.
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    // IP rate-limit BEFORE any D1 work.
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { allowed, retryAfterSec } = checkRollingWindow("vendor_lead_ip", ip, RATE_MAX, RATE_WINDOW_MS);
    if (!allowed) {
      const res = apiError("rate_limit_exceeded", "Too many requests", { status: 429, requestId });
      res.headers.set("Retry-After", String(retryAfterSec));
      return res;
    }

    let body: unknown;
    try { body = await request.json(); } catch {
      return apiError("validation_error", "Invalid JSON body", { status: 400, requestId });
    }
    const parsed = createLeadBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "validation_failed", {
        status: 400, requestId,
        details: { issues: parsed.error.issues },
      });
    }

    // Vendor existence check (lightweight SELECT 1 against manufacturers).
    const vendorRow = await env.DB
      .prepare("SELECT 1 AS x FROM manufacturers WHERE id = ?")
      .bind(parsed.data.vendorId)
      .first<{ x: number }>();
    // EBATT-896 (BS_S3): on a siteVendorOnly site only the owner org's manufacturers take a lead.
    const siteVendors = await siteVendorScope(env.DB, requestTenant(auth));
    if (!vendorRow || (siteVendors !== null && !siteVendors.includes(parsed.data.vendorId))) {
      return apiError("validation_error", "vendor_not_found", { status: 404, requestId });
    }

    recordHit("vendor_lead_ip", ip);

    const userId = auth.anon ? null : auth.context.userId;
    const lead = await insertVendorLead(env.DB, {
      vendorId: parsed.data.vendorId,
      userId,
      triggerType: parsed.data.triggerType,
      systemSpec: parsed.data.systemSpec,
      locationSummary: parsed.data.locationSummary,
      contactDetails: parsed.data.contactDetails,
      contactPreference: parsed.data.contactPreference,
    });

    const res = apiSuccess(
      { leadId: lead.id, status: "new" as const },
      { standard: "EBATT-229a", requestId },
    );
    if (auth.anon && auth.anonCookieToSet) {
      res.headers.append("Set-Cookie", auth.anonCookieToSet);
    }
    return res;
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_leads_post_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
