/**
 * PUT /api/v1/admin/users/[id]/role
 * Update a user's role. Requires super_admin.
 * Prevents self-demotion and last-super_admin demotion.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { updateUserRole, countSuperAdmins, getUserDetail } from "@/lib/admin/queries";
import { updateRoleSchema } from "@/lib/admin/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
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

    // Only super_admin can change roles
    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const { id: targetUserId } = await params;

    // Prevent self-demotion
    if (targetUserId === auth.context.userId) {
      return apiError("validation_error", "Cannot change your own role", {
        status: 400,
        requestId,
      });
    }

    // Parse and validate body
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", {
        status: 400,
        requestId,
      });
    }

    const parsed = updateRoleSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid role", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const newRole = parsed.data.role;

    // Check target user exists in this tenant
    const targetUser = await getUserDetail(env.DB, targetUserId, auth.context.tenantId);
    if (!targetUser) {
      return apiError("validation_error", "User not found", {
        status: 404,
        requestId,
      });
    }

    // Prevent demoting last super_admin
    if (targetUser.role === "super_admin" && newRole !== "super_admin") {
      const superAdminCount = await countSuperAdmins(env.DB, auth.context.tenantId);
      if (superAdminCount <= 1) {
        return apiError(
          "validation_error",
          "Cannot demote the last super_admin in this tenant",
          { status: 400, requestId },
        );
      }
    }

    const result = await updateUserRole(
      env.DB,
      targetUserId,
      newRole,
      auth.context.tenantId,
    );

    if (result.changes === 0) {
      return apiError("validation_error", "User not found", {
        status: 404,
        requestId,
      });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { user: { id: targetUserId, email: targetUser.email, role: newRole } },
      { standard: "EBATT-015", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_update_role_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
