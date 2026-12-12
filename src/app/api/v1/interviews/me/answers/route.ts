/**
 * PUT /api/v1/interviews/me/answers (EBATT-713 Sprint 5, SPEC §4.8, PRD §7.5). One answer per
 * question id: `answered`, `declined` or `not_applicable`. The order is §4.8's and nothing may
 * reorder it — JSON → Zod (400 `invalid_body`) → `formAnswerProblem` (400) → respondent state
 * (`complete` → 409 `response_complete`, `consent` → 409 `consent_required`) → the guarded writer
 * → reload → 200. Fields are checked before state so a malformed body never reads D1.
 *
 * The writer's outcomes map straight to the vocabulary: `question_not_in_set` and A8's
 * `guide_required` are 400s, and every guarded upsert changing 0 rows is a 409
 * `response_not_writable`. The reported `remaining`/`total` come from the same
 * `loadRespondentState` the next GET uses (Claim ↔ Effect); A8 leaves the two numbers unreconciled
 * for a two-guide respondent, so they may legitimately differ.
 *
 * Amendment A9 keeps the body schema in `respondent-bodies.ts`; A3 keeps every log line in
 * `withRespondent`. `method` is PUT only: there is no POST or GET export in this file.
 */
import type { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/api/response";
import { formAnswerProblem, recordFormAnswer } from "@/lib/interviews/answer-writer";
import { coreQuestionCount, type InterviewRespondentStage } from "@/lib/interviews/progress";
import {
  respondentAnswerSchema, type RespondentAnswerBody, type RespondentAnswerResult,
} from "@/lib/interviews/respondent-bodies";
import {
  RESPONDENT_STANDARD, respondentRefusal, withRespondent,
} from "@/lib/interviews/respondent-route";
import { loadRespondentState } from "@/lib/interviews/respondent-state";

export const dynamic = "force-dynamic";

/** The three codes `formAnswerProblem` returns (SPEC §5 case 12), each worded once. */
const ANSWER_REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  answer_text_required: "An answered question needs answer text",
  answer_not_allowed: "A declined or not-applicable answer carries no text",
  structured_too_large: "That structured answer is too large",
};

/** §4.8 parse step: malformed JSON and a Zod failure are the same 400 `invalid_body`. */
async function readAnswerBody(
  request: NextRequest,
  requestId: string,
): Promise<RespondentAnswerBody | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (error) {
    void error;
    return respondentRefusal(requestId, 400, "invalid_body", "A JSON body is required");
  }
  const parsed = respondentAnswerSchema.safeParse(raw);
  if (!parsed.success) {
    return respondentRefusal(requestId, 400, "invalid_body", "Invalid interview answer body", {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** §4.8's state refusals: a completed interview and a lapsed consent both refuse a write. */
function answerStateRefusal(
  stage: InterviewRespondentStage, requestId: string,
): Response | null {
  if (stage === "complete") {
    return respondentRefusal(requestId, 409, "response_complete", "This interview is already complete");
  }
  if (stage === "consent") {
    return respondentRefusal(requestId, 409, "consent_required", "Accept the current consent notice first");
  }
  return null;
}

export async function PUT(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_answers_put_error", async (caller) => {
    const body = await readAnswerBody(request, caller.requestId);
    if (body instanceof Response) return body;
    const problem = formAnswerProblem(body);
    if (problem !== null) {
      return respondentRefusal(
        caller.requestId, 400, problem, ANSWER_REFUSAL_MESSAGES[problem] ?? "Invalid answer",
      );
    }
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const stateRefusal = answerStateRefusal(state.stage, caller.requestId);
    if (stateRefusal) return stateRefusal;
    const outcome = await recordFormAnswer(caller.env.DB, state.pinned, body);
    if (outcome.kind === "question_not_in_set") {
      return respondentRefusal(
        caller.requestId, 400, "question_not_in_set", "That question is not in this respondent's set",
      );
    }
    if (outcome.kind === "guide_required") {
      return respondentRefusal(
        caller.requestId, 400, "guide_required", "Name the guide this closing answer belongs to",
      );
    }
    if (outcome.kind === "not_writable") {
      return respondentRefusal(
        caller.requestId, 409, "response_not_writable", "No response was writable for that answer",
      );
    }
    const reloaded = await loadRespondentState(caller.env.DB, caller.invitation);
    const result: RespondentAnswerResult = {
      questionId: body.questionId,
      disposition: body.disposition,
      remaining: reloaded.remaining,
      total: coreQuestionCount(reloaded.pinned),
    };
    return apiSuccess(result, {
      standard: RESPONDENT_STANDARD,
      requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime),
    });
  });
}
