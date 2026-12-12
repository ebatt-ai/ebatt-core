/**
 * PATCH /api/v1/admin/vendor-services/[id] — approve or reject a pending service.
 * Body: { action: 'approve' | 'reject', reason?: string } (reason required + ≤500 chars when reject).
 * Auth: authenticateRequest + requirePlatformRole('admin') (operator staff).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { approveService, rejectService } from "@/lib/vendor-listings/services-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

const adminApprovalSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().min(1).max(500) }),
]);

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const env = { DB: cfCtx?.env?.DB as D1Database };
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    }

    const { id } = await params;

    let body: unknown;
    try { body = await request.json(); } catch {
      return apiError("validation_error", "Invalid JSON body", { status: 400, requestId });
    }
    const parsed = adminApprovalSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "validation_failed", {
        status: 400, requestId,
        details: { issues: parsed.error.issues },
      });
    }

    const service =
      parsed.data.action === "approve"
        ? await approveService(env.DB, id)
        : await rejectService(env.DB, id, parsed.data.reason);

    if (!service) {
      return apiError("validation_error", "Service not found", { status: 404, requestId });
    }

    return apiSuccess({ service }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_vendor_service_patch_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
