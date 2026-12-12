/**
 * GET /api/v1/orgs/current — the caller's acting organisation (MT-P1A-S1B, ADR-044 rule 2).
 * Requires a session cookie or an API key; the actor is resolved by authenticateRequest.
 * `result` is the ActorContext: org (null when the caller has no membership yet), the
 * membership role and project access, canSeeCost, the acting org's active capabilities,
 * and isOperatorStaff.
 *
 * PUT /api/v1/orgs/current — stores the acting org for this browser session (EBATT-669).
 * Body `{ orgId: string | null }`; `null` clears the stored choice. A session cookie is
 * required (the choice is per session, user_sessions.acting_org_id); API keys answer 400
 * because they always act as their default organisation. Error order: 503 (no DB) →
 * 401/403 (auth) → 400 (API key or no session id) → 400 (body) → 403 (not a membership)
 * → 200. `result` is the re-read ActorContext after the write, never one built from the
 * request.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { setActingOrg } from "@/lib/orgs/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const SwitchBody = z.object({ orgId: z.string().min(1).max(128).nullable() }).strict();

/** The 400 for an API key or a session without an id; the route test and the probe pin this text. */
const SESSION_ONLY_MESSAGE =
  "The acting organisation is chosen per browser session; API keys act as their default organisation.";
/** The 400 for a body that is not `{ orgId: string | null }`. */
const BODY_MESSAGE = "Body must be { orgId: string | null }.";
/** The 403 when setActingOrg refuses the org (not an active membership of the caller). */
const NOT_A_MEMBER_MESSAGE = "You are not a member of that organisation.";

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

    return apiSuccess(auth.context.actor, {
      standard: "EBATT-040",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_current_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to resolve the acting organisation", { status: 500, requestId });
  }
}

export async function PUT(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const { sessionId, userId } = auth.context;
    if (auth.context.authMethod !== "session" || !sessionId) {
      return apiError("validation_error", SESSION_ONLY_MESSAGE, { status: 400, requestId });
    }
    const parsed = SwitchBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return apiError("validation_error", BODY_MESSAGE, { status: 400, requestId });
    if (!(await setActingOrg(env.DB, sessionId, userId, parsed.data.orgId))) {
      return apiError("authorization_error", NOT_A_MEMBER_MESSAGE, { status: 403, requestId });
    }
    const actor = await loadActorContext(env.DB, userId, requestTenant(auth).id, sessionId);
    return apiSuccess(actor, { standard: "EBATT-669", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({ event: "orgs_switch_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "Unable to switch the acting organisation", { status: 500, requestId });
  }
}
