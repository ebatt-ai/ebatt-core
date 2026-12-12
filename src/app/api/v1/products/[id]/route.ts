/**
 * GET /api/v1/products/:id: one registry product and its typed spec (EBATT-687, MT-P2-S1).
 * Engineering values only: loadTypedSpec strips the typed table's money columns (ADR-046
 * decision 3; SPEC S-6). Visibility is the list route's rule, so an absent or invisible product
 * is a 404, never a 403; a product whose typed row was deleted keeps its registry row and
 * returns spec: null.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { getProductById, productViewer } from "@/lib/products/queries";
import { productIdSchema } from "@/lib/products/schemas";
import { loadTypedSpec } from "@/lib/products/spec-loader";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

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
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const { id: rawId } = await params;
    const idValidation = productIdSchema.safeParse(rawId);
    if (!idValidation.success) return apiError("validation_error", "Invalid product ID", { requestId });
    const product = await getProductById(env.DB, productViewer(auth), idValidation.data);
    if (!product) return apiError("validation_error", "Product not found", { status: 404, requestId });
    const spec = await loadTypedSpec(env.DB, product);
    return apiSuccess(
      { product, spec },
      { standard: "EBATT-687", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "product_detail_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
