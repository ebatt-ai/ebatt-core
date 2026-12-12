/**
 * POST /api/v1/admin/manufacturers/[id]/reject
 * Reject a pending manufacturer registration.
 * Sends rejection email (awaited — Workers terminate unawaited promises).
 * Requires admin role.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { adminRejectRegistrationSchema } from "@/lib/quotes/schemas";
import {
  rejectRegistration,
  getManufacturerUser,
} from "@/lib/manufacturer-auth/registration-queries";
import { sendRegistrationRejectionEmail } from "@/lib/manufacturer-auth/registration-emails";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const env = {
      DB: cfCtx?.env?.DB as D1Database,
      RESEND_API_KEY: (cfCtx?.env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY ?? "") as string,
    };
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
    const manufacturerId = parseInt(id, 10);
    if (isNaN(manufacturerId) || manufacturerId <= 0) {
      return apiError("validation_error", "Invalid manufacturer ID", { status: 400, requestId });
    }

    let body: unknown = {};
    try {
      body = await request.json();
    } catch {
      // Body is optional for reject
    }

    const parsed = adminRejectRegistrationSchema.safeParse(body);
    const reason = parsed.success ? parsed.data.reason : undefined;

    const result = await rejectRegistration(env.DB, manufacturerId, reason);
    if (result.changes === 0) {
      return apiError("validation_error", "Manufacturer not found or not in pending status", {
        status: 404,
        requestId,
      });
    }

    // Must await — Cloudflare Workers terminate unawaited promises after response
    const user = await getManufacturerUser(env.DB, manufacturerId);
    if (user) {
      const rejResult = await sendRegistrationRejectionEmail(
        user.email,
        user.companyName,
        env.RESEND_API_KEY,
        reason,
      );
      if (!rejResult.success) {
        console.error("Failed to send registration rejection email:", rejResult.error);
      }
    }

    return apiSuccess(
      { manufacturerId, status: "suspended" },
      { standard: "EBATT-041", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_reject_registration_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
