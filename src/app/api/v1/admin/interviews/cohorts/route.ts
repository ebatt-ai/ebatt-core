/**
 * GET|POST /api/v1/admin/interviews/cohorts (EBATT-701 Sprint 5, PRD §7.9, §8 IC_S1).
 * Home site only → cookie session → requirePlatformRole(…, "admin"). POST refuses a second open
 * cohort of a registration kind: 409, error.details.code "registration_cohort_open".
 * Logs carry the event, request id and error message only — never a cohort body.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import type { AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { createCohort, listCohorts } from "@/lib/interviews/cohort-queries";
import {
  interviewRouteEnv, refuseOffHomeSite, requireOperatorSession, type InterviewRouteEnv,
} from "@/lib/interviews/route-context";
import {
  INTERVIEW_COHORT_KINDS, INTERVIEW_GUIDE_IDS, INTERVIEW_REGISTRATION_GUIDE_ID, isRegistrationCohortKind,
} from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-701";
const NAME_MAX = 120;

const createCohortBody = z
  .object({
    kind: z.enum(INTERVIEW_COHORT_KINDS),
    guideId: z.enum(INTERVIEW_GUIDE_IDS),
    name: z.string().trim().min(1).max(NAME_MAX),
    aiEnabled: z.boolean().default(false),
  })
  .strict()
  .refine(
    (b) => isRegistrationCohortKind(b.kind)
      ? b.guideId === INTERVIEW_REGISTRATION_GUIDE_ID && !b.aiEnabled
      : b.guideId !== INTERVIEW_REGISTRATION_GUIDE_ID,
    { message: "A registration cohort uses guide NS without the AI interviewer; an invited cohort uses A1 to A7" },
  );

/** Home site → env → session → operator staff. The guard is literal for the census. */
async function resolveOperator(
  request: NextRequest,
  requestId: string,
): Promise<{ env: InterviewRouteEnv; context: AuthContext } | Response> {
  const env = interviewRouteEnv(requestId);
  if (env instanceof Response) return env;
  const offSite = await refuseOffHomeSite(request, env, requestId);
  if (offSite) return offSite;
  const context = await requireOperatorSession(request, env, requestId);
  if (context instanceof Response) return context;
  const authorization = requirePlatformRole(context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  return { env, context };
}

function logUnexpected(requestId: string, error: unknown): void {
  console.error(
    JSON.stringify({
      event: "interview_cohorts_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, requestId);
    if (operator instanceof Response) return operator;
    const cohorts = await listCohorts(operator.env.DB);
    return apiSuccess(
      { cohorts },
      {
        standard: STANDARD,
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, requestId);
    if (operator instanceof Response) return operator;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError(
        "validation_error",
        "Body must be JSON { kind, guideId, name, aiEnabled? }",
        { requestId },
      );
    }
    const parsed = createCohortBody.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid cohort request", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const outcome = await createCohort(operator.env.DB, parsed.data, operator.context.userId);
    if (outcome.kind === "registration_open") {
      return apiError(
        "validation_error",
        "An open cohort of this registration kind already exists; close it first",
        { status: 409, requestId, details: { code: "registration_cohort_open" } },
      );
    }
    return apiSuccess(
      { cohort: outcome.cohort },
      {
        standard: STANDARD,
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
        status: 201,
      },
    );
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
