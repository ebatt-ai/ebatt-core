/**
 * The respondent routes' shared chain (EBATT-713 Sprint 1, PRD §6 Privacy, §7.5 step 2; ADR-061
 * decision 4). Order, and nothing may reorder it:
 *
 *   env (503, missing D1) → home site (404 on a tenant host, before authentication) →
 *   `authenticateRequest` (its own status, 401 when signed out) → session only
 *   (`authMethod !== "session"` is 401 `session_required`: an API key proves no verified address) →
 *   the `sent` invitation for the session email, trimmed and lower-cased (else 404
 *   `invitation_not_found` with the caller's own address in `details.signedInAs`; a withdrawn
 *   invitation for that address adds `withdrawn`, `withdrawnAt` and `artefactsPendingDeletion`
 *   (EBATT-742)).
 *
 * This is not an operator helper: `requirePlatformRole` is deliberately absent, so these routes stay
 * out of `src/__tests__/admin-route-census.test.ts`. `requireOperatorSession` is not reused either
 * because it answers 403 where a respondent API key must be a 401.
 *
 * Logging (amendment A3): `withRespondent` logs exactly `{ event, requestId, errorName }`. No
 * email, name, request body, answer or question text can enter that line.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  findSentInvitation,
  findWithdrawnInvitation,
  type RespondentInvitation,
} from "./respondent-access";
import { interviewRouteEnv, refuseOffHomeSite, type InterviewRouteEnv } from "./route-context";

/** Recorded in every respondent response's `metadata.standard`. */
export const RESPONDENT_STANDARD = "EBATT-713";

/** What a matched route handler receives: the invitation stands in for any respondent id. */
export interface RespondentCaller {
  env: InterviewRouteEnv;
  context: AuthContext;
  invitation: RespondentInvitation;
  requestId: string;
  startTime: number;
}

/**
 * A refusal with its machine code in `error.details.code`. 401 is `authentication_error`; every
 * other status (400, 404, 409) is `validation_error` because `apiError` has no conflict type.
 */
export function respondentRefusal(
  requestId: string,
  status: 400 | 401 | 404 | 409,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): Response {
  const type = status === 401 ? "authentication_error" : "validation_error";
  return apiError(type, message, { status, requestId, details: { code, ...extra } });
}

/** The chain above; a `Response` is the refusal to return as-is. */
export async function resolveRespondentCaller(
  request: NextRequest,
  requestId: string,
  startTime: number,
): Promise<RespondentCaller | Response> {
  const env = interviewRouteEnv(requestId);
  if (env instanceof Response) return env;
  const offSite = await refuseOffHomeSite(request, env, requestId);
  if (offSite) return offSite;
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  if (auth.context.authMethod !== "session") {
    return respondentRefusal(
      requestId,
      401,
      "session_required",
      "Interview pages accept a signed-in session only",
    );
  }
  const email = auth.context.email.trim().toLowerCase();
  const invitation = await findSentInvitation(env.DB, email);
  if (!invitation) {
    return respondentRefusal(
      requestId,
      404,
      "invitation_not_found",
      "No interview invitation for this address",
      await notFoundDetails(env.DB, email),
    );
  }
  return { env, context: auth.context, invitation, requestId, startTime };
}

/**
 * EBATT-742 (A-2, A-3): the 404's details once `sent` has missed. A `withdrawn` invitation for the
 * address adds `withdrawn`, `withdrawnAt` and `artefactsPendingDeletion`; anything else, `revoked`
 * included, keeps `signedInAs` alone.
 */
async function notFoundDetails(db: D1Database, email: string): Promise<Record<string, unknown>> {
  const withdrawn = await findWithdrawnInvitation(db, email);
  if (withdrawn === null) return { signedInAs: email };
  return { signedInAs: email, withdrawn: true, ...withdrawn };
}

/** The request id, the chain, and a catch that logs no interview data (A3). */
export async function withRespondent(
  request: NextRequest,
  event: string,
  handle: (caller: RespondentCaller) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const startTime = performance.now();
  try {
    const caller = await resolveRespondentCaller(request, requestId, startTime);
    if (caller instanceof Response) return caller;
    return await handle(caller);
  } catch (error) {
    console.error(
      JSON.stringify({
        event,
        requestId,
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { status: 500, requestId });
  }
}
