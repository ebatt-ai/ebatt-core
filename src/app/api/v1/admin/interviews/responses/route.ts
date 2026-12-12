/**
 * GET /api/v1/admin/interviews/responses (EBATT-721 Sprint 1, PRD §7.9, §8 IC_S8).
 * Home site → cookie session (API key 403 session_required) → requirePlatformRole(…, "admin") →
 * query (400 invalid_query) → the list, newest first.
 * POST (IC_S9, EBATT-726 Sprint 2): env → home site → cookie session → requirePlatformRole(…, "admin") →
 * strict operator-entry body (400 invalid_body) → the guarded writer → 201 with the rows read back, or a
 * refusal naming the reason. One audit line of ids, the guide and the count; never a name or an answer.
 * A4 (PROVISIONAL): 409 contact_withdrawn / respondent_exists, naming neither the address nor the row.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { DEFAULT_TENANT_ID, resolveTenantById } from "@/lib/api/tenant";
import { bankSet } from "@/lib/interviews/content/question-bank";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_CONSENT_TEXTS,
  INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
} from "@/lib/interviews/content/consent-texts";
import { copyContentFromOperatorEntry } from "@/lib/interviews/copy-content";
import { deliverInterviewCopy } from "@/lib/interviews/copy-email";
import {
  recordOperatorEntry, type OperatorEntryInput, type OperatorEntryOutcome,
  type OperatorEntryResult,
} from "@/lib/interviews/operator-entry";
import {
  OPERATOR_ENTRY_MESSAGES, OPERATOR_ENTRY_STANDARD, operatorEntrySchema,
} from "@/lib/interviews/operator-entry-schema";
import { REVIEW_LIST_LIMIT, listReviewResponses } from "@/lib/interviews/review-queries";
import {
  readReviewBody, reviewRefusal, reviewRouteFailure, reviewSuccess,
} from "@/lib/interviews/review-route";
import { resolveInterviewSession, type InterviewRouteEnv } from "@/lib/interviews/route-context";
import { INTERVIEW_GUIDE_IDS, INTERVIEW_RESPONSE_STATUSES } from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";

const ID_MAX = 64;

const listQuery = z
  .object({
    cohortId: z.string().min(1).max(ID_MAX).optional(),
    guideId: z.enum(INTERVIEW_GUIDE_IDS).optional(),
    status: z.enum(INTERVIEW_RESPONSE_STATUSES).optional(),
  })
  .strict();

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
    const query = listQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!query.success) {
      return reviewRefusal(requestId, 400, "invalid_query", "Filters are cohortId, guideId and status");
    }
    const page = await listReviewResponses(session.env.DB, query.data);
    return reviewSuccess({ ...page, limit: REVIEW_LIST_LIMIT }, requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_responses_list_error", requestId, error);
  }
}

/** OperatorEntryOutcome → HTTP. Only "recorded" is a 201; no `default`, so a new kind fails to compile. */
function respondToEntry(outcome: OperatorEntryOutcome, requestId: string, startTime: number): Response {
  switch (outcome.kind) {
    case "recorded":
      return apiSuccess(outcome.result, {
        standard: OPERATOR_ENTRY_STANDARD, requestId, status: 201,
        responseTimeMs: Math.round(performance.now() - startTime),
      });
    case "invalid_answers":
      return reviewRefusal(requestId, 400, outcome.problem.code,
        OPERATOR_ENTRY_MESSAGES[outcome.problem.code], { questionIds: outcome.problem.questionIds });
    case "consent_text_changed":
      return reviewRefusal(requestId, 409, "consent_text_changed", "The consent notice has changed",
        { activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION });
    case "cohort_not_found":
      return reviewRefusal(requestId, 404, "cohort_not_found", "Cohort not found");
    case "cohort_not_invited":
      return reviewRefusal(requestId, 400, "cohort_not_invited",
        "An interview is entered into an invited cohort, not a registration cohort");
    case "cohort_closed":
      return reviewRefusal(requestId, 409, "cohort_closed", "The cohort is closed");
    case "contact_withdrawn":
      return reviewRefusal(requestId, 409, "contact_withdrawn",
        "This address belongs to a withdrawn invitation and is not contacted again; nothing was recorded");
    case "respondent_exists":
      return reviewRefusal(requestId, 409, "respondent_exists",
        "An active respondent already has this email address; nothing was recorded");
  }
}

/** C3: email the operator-supplied address its copy; no address means no send. Never throws. */
async function sendOperatorCopy(
  env: InterviewRouteEnv, body: OperatorEntryInput, result: OperatorEntryResult, requestId: string,
): Promise<void> {
  const to = body.respondent.email?.trim().toLowerCase();
  if (to === undefined || to === "") return;
  try {
    const set = bankSet(body.guideId, result.bankVersion);
    const notice = INTERVIEW_CONSENT_TEXTS[INTERVIEW_LIVE_ENTRY_CONSENT_VERSION];
    if (set === null || notice === undefined) return;
    const { fromEmail } = await resolveTenantById(DEFAULT_TENANT_ID, env);
    await deliverInterviewCopy(env.DB, {
      respondentId: result.respondentId,
      to,
      content: copyContentFromOperatorEntry({
        guideId: body.guideId, bankVersion: result.bankVersion, questions: set.questions,
        answers: body.answers.map((answer) => ({
          questionId: answer.questionId, disposition: answer.disposition,
          answerText: answer.answerText ?? null,
        })),
        recipientName: body.respondent.personName ?? null,
        organisationName: body.respondent.organisationName ?? null,
        noticeSections: notice.sections, completedAt: null,
      }),
    }, { apiKey: env.RESEND_API_KEY, apiBase: env.RESEND_API_BASE, fromEmail });
  } catch (error) {
    void error;
    console.error(JSON.stringify({ event: "interview_copy_error", requestId }));
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const body = await readReviewBody(request, operatorEntrySchema, requestId);
    if (body instanceof Response) return body;
    const operatorUserId = session.context.userId;
    const outcome = await recordOperatorEntry(session.env.DB, body, operatorUserId);
    if (outcome.kind === "recorded") {
      console.log(JSON.stringify({
        event: "interview_operator_entry_recorded", requestId, operatorUserId,
        responseId: outcome.result.responseId, guideId: outcome.result.guideId,
        answerCount: outcome.result.answerCount,
      }));
      await sendOperatorCopy(session.env, body, outcome.result, requestId);
    }
    return respondToEntry(outcome, requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_operator_entry_error", requestId, error);
  }
}
