/**
 * GET /api/v1/orgs/current/members — the acting business organisation's members and pending
 * invitations (EBATT-669 Sprint 4).
 *
 * Owner/admin only, answered before any D1 read (`orgAdminDenial`). The org id comes only from
 * the server-side ActorContext; the request never names an organisation. The two reads run in
 * parallel and are scoped by that id.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { orgAdminDenial } from "@/lib/orgs/admin-guard";
import { listPendingInvitations } from "@/lib/orgs/invitations";
import { listMembers } from "@/lib/orgs/members";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<Response> {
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

    const [members, invitations] = await Promise.all([
      listMembers(env.DB, org.id),
      listPendingInvitations(env.DB, org.id),
    ]);

    return apiSuccess({ org, members, invitations }, {
      standard: "EBATT-669",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_members_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to list members", { status: 500, requestId });
  }
}
