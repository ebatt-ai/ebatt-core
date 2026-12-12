/**
 * DELETE /api/v1/orgs/current/invitations/{id} — revoke a pending invitation of the acting
 * business organisation (EBATT-669 Sprint 5).
 *
 * Owner/admin only, answered before any D1 read (`orgAdminDenial`). The org id and the actor's
 * user id come only from the server-side ActorContext; the path names only the invitation.
 * `revokeInvitation` scopes the UPDATE by the acting org id and re-checks the actor inside it
 * (amendment A2), so another org's id answers 404 and a demoted actor answers 403.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { orgAdminDenial } from "@/lib/orgs/admin-guard";
import { revokeInvitation } from "@/lib/orgs/invitations";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const actor = auth.context.actor;
    const denial = orgAdminDenial(actor);
    if (denial) {
      return apiError("authorization_error", denial.message, { status: denial.status, requestId });
    }
    // orgAdminDenial returns null only for a business org with a role; TypeScript cannot see it.
    const org = actor?.org;
    if (!org) {
      return apiError("authorization_error", "You have no acting organisation.", { status: 403, requestId });
    }

    const { id } = await params;
    const result = await revokeInvitation(env.DB, org.id, id, auth.context.userId);
    if (result === "not_found") {
      return apiError("validation_error", "No pending invitation with that id.", { status: 404, requestId });
    }
    if (result === "forbidden") {
      return apiError("authorization_error", `Your role in ${org.name} no longer allows this change.`, {
        status: 403, requestId,
      });
    }

    return apiSuccess({ revoked: true }, {
      standard: "EBATT-669",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_invite_revoke_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to revoke the invitation", { status: 500, requestId });
  }
}
