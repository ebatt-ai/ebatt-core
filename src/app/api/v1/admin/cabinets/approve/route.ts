/**
 * POST /api/v1/admin/cabinets/approve
 * Admin approve or reject a pending cabinet submission.
 * Body: { pendingId: string, action: 'approve' | 'reject', reason?: string }
 * EBATT-058 Sprint 4.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { approveCabinet, rejectCabinet } from "@/lib/cabinets/pending-queries";
import type { D1Database } from "@/lib/cloudflare-types";
import { z } from "zod";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const bodySchema = z.object({
  pendingId: z.string().min(1),
  action: z.enum(["approve", "reject"]),
  reason: z.string().max(500).optional(),
});

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }

    const { pendingId, action, reason } = parsed.data;

    if (action === "approve") {
      const result = await approveCabinet(env.DB, pendingId, auth.context.userId);
      return apiSuccess(
        { action: "approved", pendingId, cabinetId: result.cabinetId },
        { standard: "EBATT-058", requestId },
      );
    }

    if (!reason) {
      return apiError(
        "validation_error",
        "Rejection reason is required",
        { requestId },
      );
    }

    await rejectCabinet(env.DB, pendingId, auth.context.userId, reason);
    return apiSuccess(
      { action: "rejected", pendingId },
      { standard: "EBATT-058", requestId },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("not found") || message.includes("already")) {
      return apiError("validation_error", message, { requestId });
    }
    console.error(
      JSON.stringify({
        event: "cabinet_approve_error",
        requestId,
        error: message,
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
