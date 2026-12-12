/**
 * Shared auth for the publisher console routes (EBATT-677 Sprint 1, spec §4.2).
 * The bodies are EBATT-671's `upload/route.ts` env and caller plumbing moved
 * verbatim: authenticate (401) → refuse the org_ebatt custodian (403 naming the
 * import route) → requireOrgCapability(actor, "C1", roles) (403). The order is
 * the A3 order pinned by EBATT-671. Routes pass their own role list so this
 * module never imports the server-only `publisher-upsert`.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { requireOrgCapability } from "@/lib/orgs/capability-guard";
import { MEMBERSHIP_ROLES, OPERATOR_ORG_ID, type MembershipRole } from "@/lib/orgs/types";

/** CF Workers env the publisher routes need: the D1 binding only. */
export interface PublisherRouteEnv {
  DB: D1Database;
}

/** A helper refusal carries the ready error envelope. */
export interface PublisherRefusal {
  refusal: Response;
}

/** An authorised caller: the acting user and the org the guard authorised. */
export interface PublisherCaller {
  userId: string;
  orgId: string;
}

/** Console reads: every membership role. Writes pass CATALOGUE_WRITE_ROLES. */
export const PUBLISHER_READ_ROLES: readonly MembershipRole[] = MEMBERSHIP_ROLES;

/** CF Workers env; a missing D1 binding is a 503, not a crash. */
export function resolvePublisherEnv(requestId: string): PublisherRouteEnv | PublisherRefusal {
  // The Workers runtime injects the binding on this global; `any` is how the
  // other routes (e.g. dc-systems/recommend/route.ts) read it, because no
  // ambient type exists for the synthesized symbol-keyed context.
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | PublisherRouteEnv
    | undefined;
  if (!env?.DB) {
    return {
      refusal: apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      }),
    };
  }
  return env;
}

/** Steps 2–4: authenticate, refuse the custodian (A3) first, then the capability
 *  guard. The order is pinned by EBATT-671's T1 and the A3 amendment. */
export async function resolvePublisherCaller(
  request: NextRequest,
  env: PublisherRouteEnv,
  requestId: string,
  roles: readonly MembershipRole[],
): Promise<PublisherCaller | PublisherRefusal> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return {
      refusal: apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      }),
    };
  }

  // A3: the custodian path owns org_ebatt rows — before the capability check.
  if (auth.context.actor?.org?.id === OPERATOR_ORG_ID) {
    return {
      refusal: apiError(
        "authorization_error",
        "Operator-custodian rows are maintained through POST /api/v1/dc-systems/import.",
        { status: 403, requestId },
      ),
    };
  }

  const guard = requireOrgCapability(auth.context.actor, "C1", roles);
  if (!guard.authorized) {
    return {
      refusal: apiError("authorization_error", guard.error, {
        status: guard.status,
        requestId,
      }),
    };
  }
  return { userId: auth.context.userId, orgId: guard.orgId };
}
