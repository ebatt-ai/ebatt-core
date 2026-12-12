/**
 * POST /api/v1/offers (EBATT-689, MT-P2-S3; SPEC §4.6, S-6, S-8). Authenticate (401) → C2 +
 * owner/admin on the acting org (403, requireOrgCapability) → body (400) → search-before-create
 * (404 when a given product id is not visible) → 201 with the stored offer. The acting org comes
 * from ActorContext, never the Host (src/lib/orgs/actor-context.ts:5-7).
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireOrgCapability } from "@/lib/orgs/capability-guard";
import { OFFER_CAPABILITY, OFFER_WRITE_ROLES } from "@/lib/products/offer-types";
import { createOffer } from "@/lib/products/offer-writer";
import { offerInputSchema } from "@/lib/products/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const guard = requireOrgCapability(auth.context.actor, OFFER_CAPABILITY, OFFER_WRITE_ROLES);
    if (!guard.authorized) return apiError("authorization_error", guard.error, { status: guard.status, requestId });
    const parsed = offerInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid offer", {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      });
    }
    const created = await createOffer(env.DB, { orgId: guard.orgId, userId: auth.context.userId }, parsed.data);
    if (!created) return apiError("validation_error", "Product not found", { status: 404, requestId });
    return apiSuccess(created, {
      standard: "EBATT-689", requestId, responseTimeMs: Math.round(performance.now() - startTime), status: 201,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "offer_create_error", requestId, error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
