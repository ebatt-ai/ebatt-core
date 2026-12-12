/**
 * PUT /api/v1/admin/interviews/responses/[id]/verdicts (EBATT-721 Sprint 4, PRD §7.9, OA-12).
 * Home site → cookie session (API key 403 session_required) → requirePlatformRole(…, "super_admin")
 * → body (400 invalid_body) → one verdict upsert. Only "recorded" is a 200; A2's incomplete response
 * is 409 response_not_complete. One audit line of ids and the vocabulary value only: evidenceText is
 * the owner's words and never reaches a log.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { readReviewBody, reviewRefusal, reviewRouteFailure, reviewSuccess } from "@/lib/interviews/review-route";
import { recordVerdict, verdictBodySchema, type VerdictOutcome } from "@/lib/interviews/verdict-queries";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

interface RouteParams { params: Promise<{ id: string }> }

/** VerdictOutcome → HTTP. Only "recorded" is a 200. */
function respond(outcome: VerdictOutcome, requestId: string, startTime: number): Response {
  switch (outcome.kind) {
    case "recorded":
      return reviewSuccess({ verdict: outcome.verdict }, requestId, startTime);
    case "not_found":
      return reviewRefusal(requestId, 404, "response_not_found", "Response not found");
    case "response_not_complete":
      return reviewRefusal(requestId, 409, "response_not_complete",
        "A verdict is recorded only once the response is complete");
    case "hypothesis_not_in_guide":
      return reviewRefusal(requestId, 400, "hypothesis_not_in_guide",
        "A verdict is recorded only for a goal hypothesis of the response's guide",
        { goalHypotheses: outcome.goalHypotheses });
    case "evidence_not_found":
      return reviewRefusal(requestId, 400, "evidence_not_found",
        "The linked answer or artefact does not belong to this response");
  }
}

export async function PUT(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "super_admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const body = await readReviewBody(request, verdictBodySchema, requestId);
    if (body instanceof Response) return body;
    const operatorUserId = session.context.userId;
    const outcome = await recordVerdict(session.env.DB, (await route.params).id, body, operatorUserId);
    if (outcome.kind === "recorded") {
      console.log(JSON.stringify({
        event: "interview_verdict_recorded", requestId, operatorUserId,
        responseId: outcome.verdict.responseId, hypothesisId: outcome.verdict.hypothesisId,
        verdict: outcome.verdict.verdict,
      }));
    }
    return respond(outcome, requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_verdict_error", requestId, error);
  }
}
