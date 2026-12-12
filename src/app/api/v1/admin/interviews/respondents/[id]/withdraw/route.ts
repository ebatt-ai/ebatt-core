/**
 * POST /api/v1/admin/interviews/respondents/[id]/withdraw (EBATT-720 Sprint 2, PRD §7.7, §7.9).
 * Home site → cookie session (API key 403 session_required) → requirePlatformRole(…,
 * "super_admin") → body (400 invalid_body) → respondent (404 respondent_not_found) → withdraw an
 * active respondent with the respondent route's batch → erase the invitation contact when
 * `eraseContact` is true. A withdrawn respondent without `eraseContact` is 409 already_withdrawn.
 * A9 (PROVISIONAL): an erase-contact call on an already withdrawn respondent also retries the
 * object delete for that respondent's `delete_pending` rows and reports the counts.
 * Logs carry the event, request id and error name only: a row may hold the respondent's words.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { resolveInterviewSession } from "@/lib/interviews/route-context";
import {
  eraseInvitationContact, findWithdrawTarget, retryPendingArtefacts, withdrawRespondent,
} from "@/lib/interviews/withdrawal";
import {
  operatorWithdrawSchema, type OperatorWithdrawBody, type OperatorWithdrawResult,
} from "@/lib/interviews/withdrawal-bodies";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-720";

interface RouteParams { params: Promise<{ id: string }> }

function refusal(requestId: string, status: 400 | 404 | 409, code: string, message: string): Response {
  return apiError("validation_error", message, { status, requestId, details: { code } });
}

async function readBody(request: NextRequest, requestId: string): Promise<OperatorWithdrawBody | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (error) {
    void error;
    return refusal(requestId, 400, "invalid_body", "A JSON body is required");
  }
  const parsed = operatorWithdrawSchema.safeParse(raw);
  return parsed.success
    ? parsed.data
    : refusal(requestId, 400, "invalid_body", "The body is { confirm: true, eraseContact?: boolean }");
}

async function withdrawAndErase(
  db: D1Database, id: string, body: OperatorWithdrawBody, requestId: string,
): Promise<OperatorWithdrawResult | Response> {
  const target = await findWithdrawTarget(db, id);
  if (target === null) return refusal(requestId, 404, "respondent_not_found", "Respondent not found");
  if (target.status === "withdrawn" && body.eraseContact !== true) {
    return refusal(requestId, 409, "already_withdrawn", "This respondent has already withdrawn");
  }
  const outcome = target.status === "active" ? await withdrawRespondent(db, target) : null;
  const contactErased = body.eraseContact === true && target.invitationId !== null
    ? await eraseInvitationContact(db, target.invitationId)
    : false;
  const pendingArtefacts = body.eraseContact === true && target.status === "withdrawn"
    ? await retryPendingArtefacts(db, target.id)
    : null;
  return {
    respondentId: target.id,
    withdrawal: outcome?.kind === "withdrawn" ? outcome.result : null,
    contactErased,
    pendingArtefacts,
  };
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "super_admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const body = await readBody(request, requestId);
    if (body instanceof Response) return body;
    const result = await withdrawAndErase(session.env.DB, (await route.params).id, body, requestId);
    if (result instanceof Response) return result;
    console.log(JSON.stringify({
      event: "interview_respondent_withdrawn", requestId,
      operatorUserId: session.context.userId, respondentId: result.respondentId,
      contactErased: result.contactErased,
    }));
    return apiSuccess(result, {
      standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : typeof error;
    console.error(JSON.stringify({ event: "interview_respondent_withdraw_error", requestId, errorName }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
