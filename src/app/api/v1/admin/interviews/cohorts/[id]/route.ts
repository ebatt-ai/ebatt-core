/**
 * GET|PATCH /api/v1/admin/interviews/cohorts/[id] (EBATT-705 Sprint 4, PRD §7.6, §7.9).
 * Home site → cookie session → requirePlatformRole(…, "admin"). GET returns the cohort with its
 * derived gate; PATCH updates name, aiEnabled or status (kind and guideId are immutable).
 * Refusal codes in error.details.code. Logs carry the event, request id and error message only —
 * never a cohort body.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import type { AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCohort, updateCohort } from "@/lib/interviews/cohort-queries";
import { listGateConfirmations } from "@/lib/interviews/gate-queries";
import { deriveGateState } from "@/lib/interviews/gate-rules";
import { resolveInterviewSession, type InterviewRouteEnv } from "@/lib/interviews/route-context";
import type { InterviewCohort } from "@/lib/interviews/types";
import { INTERVIEW_COHORT_STATUSES, isRegistrationCohortKind } from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-705";
const NAME_MAX = 120; // as POST /cohorts (src/app/api/v1/admin/interviews/cohorts/route.ts:23)

interface RouteParams { params: Promise<{ id: string }> }
interface Operator { env: InterviewRouteEnv; context: AuthContext }

const patchBody = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    aiEnabled: z.boolean().optional(),
    status: z.enum(INTERVIEW_COHORT_STATUSES).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Send at least one of name, aiEnabled, status" });

/** Session → literal admin guard (census: written out, never parameterised). */
async function resolveOperator(request: NextRequest, requestId: string): Promise<Operator | Response> {
  const session = await resolveInterviewSession(request, requestId);
  if (session instanceof Response) return session;
  const authorization = requirePlatformRole(session.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  return session;
}

function logUnexpected(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "interview_cohort_error", requestId, error: message }));
}

/** The parsed body, or a 400 that names what the endpoint accepts. Never a bare catch. */
async function readJson(request: NextRequest, requestId: string, hint: string): Promise<unknown | Response> {
  try { return await request.json(); } catch {
    return apiError("validation_error", `Body must be JSON ${hint}`, { requestId });
  }
}

function success(payload: Record<string, unknown>, requestId: string, startTime: number): Response {
  return apiSuccess(payload, { standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime) });
}

function cohortMissing(requestId: string): Response {
  return apiError("validation_error", "Cohort not found", {
    status: 404, requestId, details: { code: "cohort_not_found" },
  });
}

/** The cohort route payload: the full record plus its derived gate (spec §4.7). */
async function cohortPayload(env: InterviewRouteEnv, cohort: InterviewCohort): Promise<Record<string, unknown>> {
  const rows = await listGateConfirmations(env.DB, cohort.id);
  return { cohort, gate: deriveGateState(cohort.guideId, rows) };
}

/** PATCH: body → cohort → registration-AI refusal → the guarded update. */
async function patchRequest(
  operator: Operator, route: RouteParams, request: NextRequest, requestId: string, startTime: number,
): Promise<Response> {
  const body = await readJson(request, requestId, "{ name?, aiEnabled?, status? }");
  if (body instanceof Response) return body;
  const parsed = patchBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid cohort update", { requestId, details: { issues: parsed.error.issues } });
  }
  const cohort = await getCohort(operator.env.DB, (await route.params).id);
  if (!cohort) return cohortMissing(requestId);
  if (parsed.data.aiEnabled === true && isRegistrationCohortKind(cohort.kind)) {
    return apiError("validation_error", "A registration cohort cannot use the AI interviewer", {
      requestId, details: { code: "registration_cohort_ai" },
    });
  }
  const outcome = await updateCohort(operator.env.DB, cohort.id, parsed.data);
  if (outcome.kind === "not_found") return cohortMissing(requestId);
  if (outcome.kind === "registration_open") {
    return apiError("validation_error", "An open cohort of this registration kind already exists; close it first", {
      status: 409, requestId, details: { code: "registration_cohort_open" },
    });
  }
  return success(await cohortPayload(operator.env, outcome.cohort), requestId, startTime);
}

export async function GET(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, requestId);
    if (operator instanceof Response) return operator;
    const cohort = await getCohort(operator.env.DB, (await route.params).id);
    if (!cohort) return cohortMissing(requestId);
    return success(await cohortPayload(operator.env, cohort), requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function PATCH(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, requestId);
    if (operator instanceof Response) return operator;
    return await patchRequest(operator, route, request, requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
