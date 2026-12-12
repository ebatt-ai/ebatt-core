/**
 * GET /api/v1/products/:id/offers (EBATT-689; SPEC §4.6, S-11; OD-11).
 * Authentication is required: catalogue prices show only after sign-in. An absent or invisible
 * product is a 404, never a 403 (the EBATT-687 detail rule). Offers are read through the one
 * org-scoped module (ADR-049; S-9); the viewer is the acting org, never the Host.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listOffersForProduct } from "@/lib/products/offer-queries";
import { productIdSchema } from "@/lib/products/schemas";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProductViewer } from "@/lib/products/types";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const { id: rawId } = await params;
    const idValidation = productIdSchema.safeParse(rawId);
    if (!idValidation.success) return apiError("validation_error", "Invalid product ID", { requestId });
    const viewer: ProductViewer = { authenticated: true, orgId: auth.context.actor?.org?.id ?? null };
    const result = await listOffersForProduct(env.DB, viewer, idValidation.data);
    if (!result) return apiError("validation_error", "Product not found", { status: 404, requestId });
    return apiSuccess(result, {
      standard: "EBATT-689", requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "product_offers_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
