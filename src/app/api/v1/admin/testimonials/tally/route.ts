/**
 * GET /api/v1/admin/testimonials/tally — the operator's feature tally (EBATT-967, SPEC §4.2.3).
 * Order (C15): switch and home tenant before auth; then the operator-organisation admin check;
 * then the tenant-scoped tally across submitted, approved and declined rows (withdrawn excluded).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { featureTally, testimonialAdminGate } from "@/lib/testimonials/operator";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const gate = await testimonialAdminGate(request);
  if (!gate.allowed) {
    return apiError(gate.status === 503 ? "internal_error" : "validation_error", gate.message, {
      status: gate.status,
      requestId,
    });
  }
  const auth = await authenticateRequest(request, { DB: gate.db });
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status,
      requestId,
    });
  }
  const tally = await featureTally(gate.db, auth.context.tenantId);
  return apiSuccess({ tally }, { standard: "EBATT-967", requestId });
}
