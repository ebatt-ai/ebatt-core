/**
 * GET /api/v1/orgs — the organisations the caller may act as (EBATT-669).
 *
 * Requires a session cookie or an API key. `result.orgs` lists every membership the caller holds
 * in an active organisation, in loadActorFacts order, each with `acting` true on exactly the one
 * organisation the request's ActorContext resolved to. Operator org rows are included, so an
 * operator may act as org_ebatt. Suspended orgs are already absent from the facts read. This is a
 * second D1 read on this route only; every other route's per-request count is unchanged.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { loadActorFacts } from "@/lib/orgs/queries";
import type { SwitchableOrg } from "@/lib/orgs/types";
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

    const facts = await loadActorFacts(
      env.DB,
      auth.context.userId,
      requestTenant(auth).id,
      auth.context.sessionId,
    );
    const actingId = auth.context.actor?.org?.id ?? null;
    const orgs: SwitchableOrg[] = facts.memberships.map((m) => ({
      org: m.org,
      role: m.role,
      acting: m.org.id === actingId,
    }));

    return apiSuccess({ orgs }, {
      standard: "EBATT-669",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_list_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to list organisations", { status: 500, requestId });
  }
}
