/**
 * POST /api/v1/admin/interviews/invitations/[id]/send (EBATT-707 Sprint 3, PRD §7.6, §8 IC_S3).
 * Home site → cookie session → requirePlatformRole(…, "admin"). The claim UPDATE inside
 * sendInvitation is the gate: while the cohort's launch gate is unconfirmed the row is not claimed
 * and the answer is 409 gate_unconfirmed. `sent` means Resend accepted the message, never that it
 * was delivered (A8(c)); the result's `emailSent` is the sender's boolean, untouched. Refusal codes
 * live in error.details.code. Logs carry the event, request id and error message only — never a
 * body, an address or a name.
 */
import { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  INTERVIEW_INVITATION_FROM, sendInvitation, type InterviewSendRefusal, type SendOutcome,
} from "@/lib/interviews/invitation-send";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-707";

interface RouteParams { params: Promise<{ id: string }> }

/** D18: exhaustive, so a new refusal code is a compile error until it has a status and a sentence. */
const REFUSAL_COPY: Record<InterviewSendRefusal, { status: number; message: string }> = {
  invitation_not_found: { status: 404, message: "Invitation not found" },
  invitation_not_sendable: { status: 409, message: "This invitation cannot be sent" },
  invitation_already_sent: { status: 409, message: "This invitation was already sent" },
  send_in_progress: { status: 409, message: "This invitation is already being sent" },
  cohort_closed: { status: 409, message: "This cohort is not open" },
  gate_unconfirmed: { status: 409, message: "This cohort's launch gate is not confirmed; nothing was sent" },
};

function logUnexpected(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "interview_invitation_error", requestId, error: message }));
}

function refusalResponse(
  outcome: Extract<SendOutcome, { kind: "refused" }>, requestId: string,
): Response {
  const copy = REFUSAL_COPY[outcome.code];
  return apiError("validation_error", copy.message, {
    status: copy.status,
    requestId,
    details: outcome.gateReason === null
      ? { code: outcome.code }
      : { code: outcome.code, gateReason: outcome.gateReason },
  });
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const { env, context } = session;
    // The route no longer performs the resolveTenantById From lookup; the host check still runs
    // through resolveInterviewSession → refuseOffHomeSite → resolveTenant.
    const outcome = await sendInvitation(env.DB, (await route.params).id, {
      apiKey: env.RESEND_API_KEY, apiBase: env.RESEND_API_BASE,
      fromEmail: INTERVIEW_INVITATION_FROM, sentBy: context.userId,
    });
    if (outcome.kind === "refused") return refusalResponse(outcome, requestId);
    return apiSuccess({ invitation: outcome.invitation, emailSent: outcome.emailSent }, {
      standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
