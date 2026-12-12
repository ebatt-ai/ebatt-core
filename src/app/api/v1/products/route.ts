/**
 * GET /api/v1/products: the product registry (EBATT-687, MT-P2-S1). Anonymous reads allowed; the
 * Host does not widen visibility (SPEC S-5). A presented session or API key is validated and its
 * acting org adds that org's private products. no-store via apiSuccess.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { listProducts, productViewer } from "@/lib/products/queries";
import { listProductsQuerySchema } from "@/lib/products/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const parsed = listProductsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      });
    }
    const { category, limit, offset } = parsed.data;
    const { products, total } = await listProducts(env.DB, productViewer(auth), { category, limit, offset });
    return apiSuccess(
      { products, total, limit, offset },
      { standard: "EBATT-687", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "products_list_error", requestId, error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
