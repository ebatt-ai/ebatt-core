/**
 * POST /api/v1/quotes/:id/submit — Submit a draft quote to manufacturers.
 * Changes status from draft → submitted, creates junction table entries
 * for matched manufacturers, sets sent_at and expires_at.
 * After the stored write succeeds, it emails the RFQ's matched vendor logins and
 * invited-org owners/admins; a failed send never fails the submit.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { submitQuoteRequest } from "@/lib/quotes/queries";
import { loadRfqNotificationTargets } from "@/lib/quotes/rfq-recipients";
import { notifyRfqRecipients } from "@/lib/quotes/vendor-notify";
import { orgIdForInsert, projectScope } from "@/lib/data/project-scope";
import {
  describeRfqRouting,
  loadSiteOwnerFacts,
  resolveRfqRouting,
} from "@/lib/quotes/routing";
import {
  siteVendorOnlyRefusal,
  siteVendorRefusalResponse,
} from "@/lib/quotes/site-vendor-scope";
import { tenantSiteSettings } from "@/lib/tenant/site-settings";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
  RESEND_API_KEY?: string;
  RESEND_API_BASE?: string;
  CONTACT_ADMIN_RECIPIENT?: string;
}

// In-memory rate limiter: 20 POST requests/min/user
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before submitting more quotes.",
        { status: 429, requestId },
      );
    }

    const { id } = await params;

    // A7: the one tenant this request acts as. A D1 error here throws -> the existing catch
    // returns 500 and neither an invitation nor a junction row is written. No platform fallback.
    const tenant = requestTenant(auth);
    const owner = await loadSiteOwnerFacts(env.DB, tenant.id);
    const decision = resolveRfqRouting(owner);
    // EBATT-896 (BS_S3): a siteVendorOnly site never falls back to platform matching.
    if (siteVendorOnlyRefusal(tenantSiteSettings(tenant), decision)) {
      return siteVendorRefusalResponse(requestId, tenant.id, "submit");
    }
    const routing = describeRfqRouting(owner, decision);

    const scope = projectScope(auth.context);

    const submitResult = await submitQuoteRequest(
      env.DB,
      id,
      scope,
      env.PROJECT_DOCS,
      tenant.id,
      { orgId: orgIdForInsert(scope), routing },
    );

    if (submitResult.error === "not_found") {
      return apiError("validation_error", "Quote request not found", {
        status: 404,
        requestId,
      });
    }

    if (submitResult.error === "not_draft") {
      return apiError(
        "validation_error",
        "Only draft quotes can be submitted. Current status does not allow submission.",
        { status: 409, requestId },
      );
    }

    if (submitResult.error === "already_submitted") {
      return apiError(
        "validation_error",
        "This quote has already been submitted.",
        { status: 409, requestId },
      );
    }

    // The three refusals above are exhaustive; this guard narrows the union for the compiler.
    if (submitResult.result === null) {
      return apiError("internal_error", "An unexpected error occurred", { requestId });
    }

    // EBATT-798 (PRD V1 / OD-3): email the people this RFQ is for, after the rows are stored.
    // A failed send never fails the submit: the RFQ is stored and visible in the vendor portal.
    let manufacturersNotified = 0;
    try {
      const targets = await loadRfqNotificationTargets(env.DB, id, scope);
      if (targets !== null) {
        manufacturersNotified = (
          await notifyRfqRecipients(targets, {
            apiKey: env.RESEND_API_KEY ?? process.env.RESEND_API_KEY ?? "",
            apiBase: env.RESEND_API_BASE ?? process.env.RESEND_API_BASE,
            adminRecipient: env.CONTACT_ADMIN_RECIPIENT || process.env.CONTACT_ADMIN_RECIPIENT,
          })
        ).manufacturersNotified;
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "rfq_vendor_notify_failed",
          requestId,
          rfqId: id,
          code: error instanceof Error ? error.name : typeof error,
        }),
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(
      {
        quote: submitResult.result.quote,
        matchResults: submitResult.result.matchResults,
        manufacturersNotified,
        manufacturersMatched: submitResult.result.manufacturersMatched,
        invitationsCreated: submitResult.result.invitationsCreated,
        routingMode: submitResult.result.routingMode,
        routing: submitResult.result.routing,
      },
      {
        standard: "EBATT-040",
        requestId,
        responseTimeMs,
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_submit_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
