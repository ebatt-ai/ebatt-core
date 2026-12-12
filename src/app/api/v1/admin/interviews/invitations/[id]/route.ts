/**
 * DELETE /api/v1/admin/interviews/invitations/[id] (EBATT-707 Sprint 3, PRD §7.2, §8 IC_S3).
 * Home site → cookie session → requirePlatformRole(…, "admin"). One guarded UPDATE moves a
 * draft/sending/send_failed/sent row to revoked; the partial unique index then frees the address
 * for a new invitation. A withdrawn row is not revocable (do-not-recontact). Refusal codes live in
 * error.details.code. No body is read; logs carry the event, request id and error message only.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { revokeInvitation } from "@/lib/interviews/invitation-queries";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-707";

interface RouteParams { params: Promise<{ id: string }> }

function logUnexpected(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "interview_invitation_error", requestId, error: message }));
}

export async function DELETE(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const outcome = await revokeInvitation(session.env.DB, (await route.params).id);
    if (outcome.kind === "not_found") {
      return apiError("validation_error", "Invitation not found", {
        status: 404, requestId, details: { code: "invitation_not_found" },
      });
    }
    if (outcome.kind === "not_revocable") {
      return apiError("validation_error", "This invitation cannot be revoked", {
        status: 409, requestId, details: { code: "invitation_not_revocable", status: outcome.status },
      });
    }
    return apiSuccess({ invitation: outcome.invitation }, {
      standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
