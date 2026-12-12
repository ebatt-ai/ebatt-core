/**
 * GET /api/v1/engineering-charges/{id} (EBATT-894; plan §7): either party reads one charge. The
 * vendor side authorises on vendor_org_id from any host; the buyer side also needs the RFQ to be
 * visible through getQuoteRequestById, so a buyer-org colleague with `own` access sees nothing
 * the RFQ page would not show. Anything else is 404 "Not found" (A7).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { projectScope } from "@/lib/data/project-scope";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { readChargeById } from "@/lib/engineering-charge/store";
import { getQuoteRequestById } from "@/lib/quotes/queries";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const { id } = await params;
  const orgId = auth.context.actor?.org?.id ?? null;
  const found = orgId === null || id.length > 128 ? null : await readChargeById(env.DB, id, orgId);
  const buyerCanSeeRfq = found === null || found.read.viewer === "vendor"
    ? true
    : (await getQuoteRequestById(env.DB, found.row.rfq_id, projectScope(auth.context))) !== null;
  if (found === null || !buyerCanSeeRfq) {
    return apiError("validation_error", CHARGE_ERRORS.notFound, { status: 404, requestId });
  }
  return apiSuccess(found.read, { standard: "EBATT-894", requestId });
}
