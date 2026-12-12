/**
 * GET /api/v1/rfq-invitations — the acting organisation's RFQ inbox (MT-P1A-S2, ADR-047 rule 4).
 * Requires a session cookie or an API key; the acting org comes from ActorContext. A caller
 * with no membership gets an empty list, never another organisation's rows.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listInvitationsForOrg } from "@/lib/quotes/invitation-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // The route reads no tenant (the acting org comes from ActorContext), so A7's requestTenant
    // rule does not apply. The cast is the one match/route.ts uses to read the Worker env; the
    // no-explicit-any rule is not enabled in this repo, so no eslint-disable directive is needed
    // (an unused directive is itself a lint warning).
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const orgId = auth.context.actor?.org?.id ?? null;
    const invitations = orgId ? await listInvitationsForOrg(env.DB, orgId) : [];

    return apiSuccess(
      { invitations },
      { standard: "EBATT-040", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "rfq_invitations_list_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to list RFQ invitations", { status: 500, requestId });
  }
}
