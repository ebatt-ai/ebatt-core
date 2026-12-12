/**
 * PUT /api/v1/admin/interviews/responses/[id]/review (EBATT-721 Sprint 3, PRD §7.9).
 * Home site → cookie session (API key 403) → requirePlatformRole(…, "super_admin") → body
 * (400 invalid_body) → upsert, or 404 response_not_found. One audit line of ids only.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { readReviewBody, reviewRefusal, reviewRouteFailure, reviewSuccess } from "@/lib/interviews/review-route";
import { reviewBodySchema, writeReview } from "@/lib/interviews/review-writer";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

interface RouteParams { params: Promise<{ id: string }> }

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
    const body = await readReviewBody(request, reviewBodySchema, requestId);
    if (body instanceof Response) return body;
    const operatorUserId = session.context.userId;
    const review = await writeReview(session.env.DB, (await route.params).id, body, operatorUserId);
    if (review === null) return reviewRefusal(requestId, 404, "response_not_found", "Response not found");
    console.log(JSON.stringify({
      event: "interview_review_recorded", requestId, operatorUserId,
      responseId: review.responseId, callRecorded: review.callHeldAt !== null,
    }));
    return reviewSuccess({ review }, requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_review_error", requestId, error);
  }
}
