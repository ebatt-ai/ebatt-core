/**
 * GET and POST /api/v1/admin/interviews/cohorts/[id]/invitations (EBATT-707 Sprint 1, PRD §7.2,
 * §7.6, §8 IC_S3). Home site → cookie session → requirePlatformRole(…, "admin") → cohort 404. POST
 * takes 1-50 rows, refuses an address that already holds a live invitation (409
 * invitation_exists) before writing anything, and inserts the batch as draft rows in one
 * statement. GET returns the cohort summary and its invitations, oldest first. Refusal codes live
 * in error.details.code. Logs carry the event, request id and error message only — never a body.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import type { AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCohort } from "@/lib/interviews/cohort-queries";
import {
  INVITATION_BATCH_MAX, createInvitations, listInvitations, type NewInvitation,
} from "@/lib/interviews/invitation-queries";
import { resolveInterviewSession, type InterviewRouteEnv } from "@/lib/interviews/route-context";
import type { InterviewCohort } from "@/lib/interviews/types";
import { INTERVIEW_CHANNEL_ROLES, isRegistrationCohortKind } from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-707";
const EMAIL_MAX = 254;
const NAME_MAX = 120;

interface RouteParams { params: Promise<{ id: string }> }
interface Operator { env: InterviewRouteEnv; context: AuthContext; cohort: InterviewCohort }

const invitationRow = z.object({
  email: z.string().trim().toLowerCase().email().max(EMAIL_MAX),
  personName: z.string().trim().min(1).max(NAME_MAX).optional(),
  organisationName: z.string().trim().min(1).max(NAME_MAX).optional(),
  channelRole: z.enum(INTERVIEW_CHANNEL_ROLES),
}).strict();

const createBody = z.object({
  invitations: z.array(invitationRow).min(1).max(INVITATION_BATCH_MAX),
}).strict().refine(
  (body) => new Set(body.invitations.map((row) => row.email)).size === body.invitations.length,
  { message: "Each address may appear once" },
);

/** Home site → env → session → literal admin guard (census) → the cohort or 404. */
async function resolveOperator(
  request: NextRequest, route: RouteParams, requestId: string,
): Promise<Operator | Response> {
  const session = await resolveInterviewSession(request, requestId);
  if (session instanceof Response) return session;
  const authorization = requirePlatformRole(session.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  const cohort = await getCohort(session.env.DB, (await route.params).id);
  if (!cohort) {
    return apiError("validation_error", "Cohort not found", {
      status: 404, requestId, details: { code: "cohort_not_found" },
    });
  }
  return { ...session, cohort };
}

function logUnexpected(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "interview_invitation_error", requestId, error: message }));
}

/** The parsed body, or a 400 that names what the endpoint accepts. Never a bare catch. */
async function readJson(request: NextRequest, requestId: string): Promise<unknown | Response> {
  try { return await request.json(); } catch {
    return apiError(
      "validation_error",
      "Body must be JSON { invitations: [{ email, personName?, organisationName?, channelRole }] }",
      { requestId },
    );
  }
}

function success(
  payload: Record<string, unknown>, requestId: string, startTime: number, status = 200,
): Response {
  return apiSuccess(payload, {
    status, standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
  });
}

/** POST: body → Zod → registration/closed refusal → the one-statement create. */
async function createRequest(
  operator: Operator, request: NextRequest, requestId: string, startTime: number,
): Promise<Response> {
  const { cohort, context, env } = operator;
  const body = await readJson(request, requestId);
  if (body instanceof Response) return body;
  const parsed = createBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid invitation request", {
      requestId, details: { issues: parsed.error.issues },
    });
  }
  if (isRegistrationCohortKind(cohort.kind)) {
    return apiError("validation_error", "Registration cohorts are filled by sign-up, not invitations", {
      status: 409, requestId, details: { code: "registration_cohort_no_invitations" },
    });
  }
  if (cohort.status !== "open") {
    return apiError("validation_error", "This cohort is closed", {
      status: 409, requestId, details: { code: "cohort_closed" },
    });
  }
  const rows: NewInvitation[] = parsed.data.invitations.map((row) => ({
    email: row.email, channelRole: row.channelRole,
    personName: row.personName ?? null, organisationName: row.organisationName ?? null,
  }));
  const outcome = await createInvitations(env.DB, cohort.id, rows, context.userId);
  if (outcome.kind === "live_invitation_exists") {
    return apiError("validation_error", "Address already holds a live interview invitation", {
      status: 409, requestId, details: { code: "invitation_exists", emails: outcome.emails },
    });
  }
  return success({ invitations: outcome.invitations }, requestId, startTime, 201);
}

/** GET: the cohort summary and its invitations (A7 moved this here from Sprint 1). */
export async function GET(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, route, requestId);
    if (operator instanceof Response) return operator;
    const invitations = await listInvitations(operator.env.DB, operator.cohort.id);
    const { id, kind, guideId, name, status } = operator.cohort;
    return success({ cohort: { id, kind, guideId, name, status }, invitations }, requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, route, requestId);
    if (operator instanceof Response) return operator;
    return await createRequest(operator, request, requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
