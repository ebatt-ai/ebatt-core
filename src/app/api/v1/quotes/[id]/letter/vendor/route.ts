/**
 * GET /api/v1/quotes/:id/letter/vendor — the supplier's read of the Letter of Intent
 * (EBATT-874 Sprint 4).
 *
 * The route owns HTTP only. The switch answers 404 before anything else, the vendor authenticator
 * is the sole 401/404 split (an authenticated non-winner learns nothing), and the view module
 * decides whether clause 7 alone is shown or the stored letter and the released buyer details.
 * A lapsed letter is a 200 view, not an error: the screen must explain it.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import { authenticateVendorForLetter } from "@/lib/quotes/letter-vendor-auth";
import { getVendorLetterView } from "@/lib/quotes/letter-vendor-view";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getCloudflareEnv(): { env: Env } | undefined {
  return (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env: Env } | undefined;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isLetterOfIntentEnabled()) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const cf = getCloudflareEnv();
  if (!cf?.env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const { id } = await params;
  const auth = await authenticateVendorForLetter(request, cf.env, id);
  if (!auth.ok) {
    return auth.status === 401
      ? apiError("authentication_error", auth.error, { status: 401, requestId })
      : apiError("validation_error", auth.error, { status: 404, requestId });
  }
  const view = await getVendorLetterView(cf.env.DB, id, auth.principal.vendor);
  if (view === null) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  return apiSuccess(view, { standard: "EBATT-874", requestId });
}
