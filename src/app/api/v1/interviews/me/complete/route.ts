/**
 * POST /api/v1/interviews/me/complete (EBATT-713 Sprint 5, SPEC §4.8, PRD §7.5). No body is read:
 * the request is the respondent's decision to submit. The order is §4.8's — state (`complete` →
 * 409 `response_complete`, `consent` → 409 `consent_required`) → `remaining` (409
 * `questions_remaining` with the list in `details.remaining`) → the completion UPDATE → reload →
 * 200.
 *
 * Amendment A6: `completeInProgressResponses` counts its `RETURNING id` rows, so a 0-row UPDATE is
 * a 409 `response_not_writable`, never a 200 that claims a completion D1 did not record.
 *
 * The reported `stage` is OBSERVED from the reloaded view, never hard-coded to `"complete"` (Claim
 * ↔ Effect). `details.remaining` carries A8's list verbatim, so a two-guide respondent's refusal
 * legitimately lists a common question once per guide. A3: no logging call here.
 */
import type { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/api/response";
import { DEFAULT_TENANT_ID, resolveTenantById } from "@/lib/api/tenant";
import { listOwnArtefacts } from "@/lib/interviews/artefact-queries";
import { grantInterviewCompletionReward } from "@/lib/interviews/completion-reward";
import { copyContentFromState } from "@/lib/interviews/copy-content";
import { deliverInterviewCopy } from "@/lib/interviews/copy-email";
import type { InterviewBankGuideId } from "@/lib/interviews/content/bank-entry";
import type { RespondentCompleteResult } from "@/lib/interviews/respondent-bodies";
import {
  RESPONDENT_STANDARD, respondentRefusal, withRespondent, type RespondentCaller,
} from "@/lib/interviews/respondent-route";
import {
  loadRespondentState, meView, type RespondentMeView, type RespondentState,
} from "@/lib/interviews/respondent-state";
import { completeInProgressResponses } from "@/lib/interviews/response-queries";

export const dynamic = "force-dynamic";

/** §4.8's three refusals before the write; the respondent id continues to the UPDATE. */
async function completeReadiness(
  caller: RespondentCaller,
): Promise<Response | { respondentId: string }> {
  const state = await loadRespondentState(caller.env.DB, caller.invitation);
  if (state.stage === "complete") {
    return respondentRefusal(
      caller.requestId, 409, "response_complete", "This interview is already complete",
    );
  }
  // A `consent` stage is also the no-respondent case (SPEC §2's stage table, §4.8's refusal).
  if (state.stage === "consent" || state.respondent === null) {
    return respondentRefusal(
      caller.requestId, 409, "consent_required", "Accept the current consent notice first",
    );
  }
  if (state.remaining.length > 0) {
    return respondentRefusal(
      caller.requestId, 409, "questions_remaining", "Some questions are still open",
      { remaining: state.remaining },
    );
  }
  return { respondentId: state.respondent.id };
}

/** The 200 body from the reloaded view: the observed stage, the completion stamp and the guides. */
function completeResult(view: RespondentMeView): RespondentCompleteResult {
  return {
    stage: view.stage,
    completedAt: view.completedAt,
    // `meView.guides` is built from pinned bank sets, so the id is a bank guide id.
    guides: view.guides.map(({ guideId, bankVersion, status }) => ({
      guideId: guideId as InterviewBankGuideId, bankVersion, status,
    })),
  };
}

/** C3: one copy@1 email per submit, to the invitation address. A failure never changes the 200. */
async function sendCopy(caller: RespondentCaller, state: RespondentState): Promise<void> {
  if (state.respondent === null) return;
  try {
    const artefacts = await listOwnArtefacts(caller.env.DB, state.respondent.id);
    const { fromEmail } = await resolveTenantById(DEFAULT_TENANT_ID, caller.env);
    await deliverInterviewCopy(caller.env.DB, {
      respondentId: state.respondent.id,
      to: caller.invitation.email,
      content: copyContentFromState(state,
        artefacts.filter((row) => row.status === "stored").map((row) => row.fileName)),
    }, { apiKey: caller.env.RESEND_API_KEY, apiBase: caller.env.RESEND_API_BASE, fromEmail });
  } catch (error) {
    void error;
    console.error(JSON.stringify({ event: "interview_copy_error", requestId: caller.requestId }));
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_complete_post_error", async (caller) => {
    const ready = await completeReadiness(caller);
    if (ready instanceof Response) return ready;
    const changed = await completeInProgressResponses(caller.env.DB, ready.respondentId);
    if (changed === 0) {
      return respondentRefusal(
        caller.requestId, 409, "response_not_writable", "No response was in progress to complete",
      );
    }
    const reward = await grantInterviewCompletionReward({
      db: caller.env.DB,
      userId: caller.context.userId,
      respondentId: ready.respondentId,
      requestId: caller.requestId,
    });
    void reward; // the completion's 200 never depends on the grant
    const reloaded = await loadRespondentState(caller.env.DB, caller.invitation);
    await sendCopy(caller, reloaded);
    const view = meView(reloaded);
    return apiSuccess(completeResult(view), {
      standard: RESPONDENT_STANDARD,
      requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime),
    });
  });
}
