/**
 * GET and POST /api/v1/interviews/me (EBATT-713 Sprint 4 GET, Sprint 5 POST; SPEC §4.8, PRD §6,
 * §7.5). The respondent route chain (env → home site → session → the `sent` invitation for the
 * session email) lives in `respondent-route.ts`; this file stamps the first open on a read and runs
 * the start check order on a write. A completed read also retries a missing completion reward
 * (EBATT-BUGFIX-2781), through the idempotent grant, so the credits row lands at most once.
 *
 * POST's order IS the contract (§4.8): JSON → Zod → `form` required → every mode offered → the
 * active consent-text version → guides resolved → respondent state → the one start batch → reload,
 * and only then the 201. Three small functions keep each under 50 lines (amendment A10); the bodies
 * live in `respondent-bodies.ts` (amendment A9).
 *
 * A4: the reload after `startResponses` is what decides success. When no live consent survives the
 * batch the invitation was revoked or withdrawn in between, the guarded statements wrote nothing,
 * and the route answers 404 `invitation_not_found`. A5: the reported guides are the rows D1 holds
 * (`reloaded.pinned`), never the ones `resolveGuides` returned, and a first start whose stored set
 * differs from the resolved one is a 409 `already_started`. On a renewal the pinned sets never move
 * (`guides []`), so no comparison is made there.
 *
 * `markInvitationOpened` runs BEFORE the state read (§4.8, RA-713e): the stamp must be visible to
 * the first read the probe inspects afterwards. It is a no-op after the first visit.
 *
 * No logging call in this file: `withRespondent` owns the single `{ event, requestId, errorName }`
 * line (amendment A3). `dynamic` keeps the reads and writes off any static path.
 */
import type { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/api/response";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import type { InterviewBankGuideId } from "@/lib/interviews/content/bank-entry";
import { getCohort } from "@/lib/interviews/cohort-queries";
import { ensureInterviewCompletionReward } from "@/lib/interviews/completion-reward";
import { isConsentCurrent } from "@/lib/interviews/consent-queries";
import { resolveGuides } from "@/lib/interviews/guide-resolver";
import { interviewModesOnOffer } from "@/lib/interviews/ai/chat-access";
import {
  markInvitationOpened, type RespondentStart,
} from "@/lib/interviews/respondent-access";
import {
  respondentStartSchema, type RespondentStartBody, type RespondentStartResult,
} from "@/lib/interviews/respondent-bodies";
import {
  RESPONDENT_STANDARD, respondentRefusal, withRespondent, type RespondentCaller,
} from "@/lib/interviews/respondent-route";
import {
  loadRespondentState, meView, type RespondentMeView, type RespondentState,
} from "@/lib/interviews/respondent-state";
import { startResponses } from "@/lib/interviews/response-queries";
import type { InterviewConsentMode } from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";

/**
 * EBATT-BUGFIX-2781: a completed respondent whose first grant failed is granted on a later visit,
 * still exactly once. Best effort (binding constraint): a thrown retry never changes the GET's 200
 * and leaves completionRewardCredits null.
 */
async function readOrRetryCompletionReward(
  caller: RespondentCaller,
  respondentId: string,
): Promise<number | null> {
  try {
    return await ensureInterviewCompletionReward({
      db: caller.env.DB,
      userId: caller.context.userId,
      respondentId,
      requestId: caller.requestId,
    });
  } catch (error) {
    void error;
    return null;
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_get_error", async (caller) => {
    await markInvitationOpened(caller.env.DB, caller.invitation.id);
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const cohort = await getCohort(caller.env.DB, caller.invitation.cohortId);
    const view: RespondentMeView = {
      ...meView(state),
      modesOnOffer: interviewModesOnOffer(cohort?.aiEnabled === true),
    };
    if (state.stage === "complete" && state.respondent !== null) {
      view.completionRewardCredits = await readOrRetryCompletionReward(
        caller,
        state.respondent.id,
      );
    }
    return apiSuccess(view, {
      standard: RESPONDENT_STANDARD,
      requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime),
    });
  });
}

/** §4.8 parse step: malformed JSON and a Zod failure are the same 400 `invalid_body`. */
async function readStartBody(
  request: NextRequest,
  requestId: string,
): Promise<RespondentStartBody | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (error) {
    void error;
    return respondentRefusal(requestId, 400, "invalid_body", "A JSON body is required");
  }
  const parsed = respondentStartSchema.safeParse(raw);
  if (!parsed.success) {
    return respondentRefusal(requestId, 400, "invalid_body", "Invalid interview start body", {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** §4.8 checks 3-5, in order: form required, then every mode offered, then the active text version. */
function startBodyRefusal(
  body: RespondentStartBody,
  requestId: string,
  offeredModes: readonly InterviewConsentMode[],
): Response | null {
  if (!body.modes.includes("form")) {
    return respondentRefusal(requestId, 400, "form_mode_required", "The form is required this round");
  }
  const offered = offeredModes as readonly string[];
  const unoffered = body.modes.filter((mode) => !offered.includes(mode));
  if (unoffered.length > 0) {
    return respondentRefusal(
      requestId, 400, "mode_not_offered", "That interview mode is not offered yet",
      { modes: unoffered, offered },
    );
  }
  if (body.consentTextVersion !== INTERVIEW_ACTIVE_CONSENT_VERSION) {
    return respondentRefusal(
      requestId, 409, "consent_text_changed", "The consent notice has changed",
      { activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
    );
  }
  return null;
}

/** §4.8's two state refusals; a `consent` stage continues into the start batch. */
function startStateRefusal(state: RespondentState, requestId: string): Response | null {
  if (state.stage === "complete") {
    return respondentRefusal(requestId, 409, "response_complete", "This interview is already complete");
  }
  if (state.stage === "answering") {
    return respondentRefusal(requestId, 409, "already_started", "This interview has already started");
  }
  return null;
}

/** The 201 body: the stage and guides read back from D1 (A5), never the resolved ones. */
function startResult(state: RespondentState): RespondentStartResult {
  return {
    stage: state.stage,
    guides: state.pinned.map((entry) => ({
      guideId: entry.set.guideId,
      bankVersion: entry.set.version,
    })),
  };
}

/** §4.8 checks 6-9: state, the one start batch, the A4 reload and A5's stored-guides comparison. */
async function startInterview(
  caller: RespondentCaller,
  body: RespondentStartBody,
  guides: readonly InterviewBankGuideId[],
): Promise<Response> {
  const db = caller.env.DB;
  const requestId = caller.requestId;
  const state = await loadRespondentState(db, caller.invitation);
  const stateRefusal = startStateRefusal(state, requestId);
  if (stateRefusal) return stateRefusal;
  const start: RespondentStart = {
    invitation: caller.invitation,
    userId: caller.context.userId,
    sectors: [...new Set(body.sectors)],
    sectorOther: body.sectorOther ?? null,
    organisationName: body.organisationName ?? caller.invitation.organisationName,
    roleTitle: body.roleTitle ?? null,
    country: body.country ?? null,
  };
  const firstStart = state.responses.length === 0;
  await startResponses(db, start, body.modes, firstStart ? guides : []);
  const reloaded = await loadRespondentState(db, caller.invitation);
  // A4: no live consent after the batch means the invitation stopped being `sent` in between.
  if (!isConsentCurrent(reloaded.consent)) {
    return respondentRefusal(
      requestId, 404, "invitation_not_found", "No interview invitation for this address",
      { signedInAs: caller.invitation.email },
    );
  }
  const storedGuides = reloaded.pinned.map((entry) => entry.set.guideId);
  // A5: only a first start pins guides, so only there can the stored set differ from the resolved one.
  if (firstStart && storedGuides.join(",") !== guides.join(",")) {
    return respondentRefusal(
      requestId, 409, "already_started", "This interview has already started",
      { guides: storedGuides },
    );
  }
  const result = startResult(reloaded);
  return apiSuccess(result, {
    status: 201,
    standard: RESPONDENT_STANDARD,
    requestId,
    responseTimeMs: Math.round(performance.now() - caller.startTime),
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_post_error", async (caller) => {
    const body = await readStartBody(request, caller.requestId);
    if (body instanceof Response) return body;
    const offered = interviewModesOnOffer(
      (await getCohort(caller.env.DB, caller.invitation.cohortId))?.aiEnabled === true,
    );
    const refusal = startBodyRefusal(body, caller.requestId, offered);
    if (refusal) return refusal;
    const guides = resolveGuides(
      caller.invitation.channelRole, [...new Set(body.sectors)], body.sectorOther !== undefined,
    );
    if (guides.length === 0) {
      return respondentRefusal(caller.requestId, 400, "sector_required", "Pick at least one sector");
    }
    return startInterview(caller, body, guides);
  });
}
