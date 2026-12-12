/**
 * GET /api/v1/admin/interviews/evidence (EBATT-721 Sprint 5, PRD §7.9, owner decision S-1).
 * Home site → cookie session (API key 403 session_required) → requirePlatformRole(…, "admin")
 * → the evidence board. No query parameters: a query string is ignored. Read-only; nothing is
 * stored, so a withdrawal recomputes the tally and the counter on the next read.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { loadEvidenceBoard } from "@/lib/interviews/evidence-tally";
import { reviewRouteFailure, reviewSuccess } from "@/lib/interviews/review-route";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    return reviewSuccess(await loadEvidenceBoard(session.env.DB), requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_evidence_error", requestId, error);
  }
}
