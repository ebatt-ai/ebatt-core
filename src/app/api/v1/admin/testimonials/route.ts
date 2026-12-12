import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  OPERATOR_LIST_STATUSES,
  listTestimonials,
  testimonialAdminGate,
  type OperatorListStatus,
} from "@/lib/testimonials/operator";

export const dynamic = "force-dynamic";

/**
 * EBATT-967 (TM_S4) — the operator testimonial queue and the dashboard probe.
 * Order (C15): switch and home tenant before auth; then the operator-organisation admin check;
 * then `?probe=1` or the `?status` filter and the list. Declined and withdrawn rows never appear.
 */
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
  const url = new URL(request.url);
  if (url.searchParams.get("probe") === "1") {
    return apiSuccess({ enabled: true }, { standard: "EBATT-967", requestId });
  }
  const requested = url.searchParams.get("status");
  if (requested !== null && !(OPERATOR_LIST_STATUSES as readonly string[]).includes(requested)) {
    return apiError("validation_error", "status must be submitted or approved", { requestId });
  }
  const testimonials = await listTestimonials(
    gate.db,
    auth.context.tenantId,
    (requested ?? undefined) as OperatorListStatus | undefined,
  );
  return apiSuccess({ testimonials }, { standard: "EBATT-967", requestId });
}
