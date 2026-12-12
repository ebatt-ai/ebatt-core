/**
 * GET, POST and DELETE /api/v1/interviews/needs-survey (EBATT-723; PRD §7.11, §9.4). Order, which
 * nothing may reorder: env (503) → ?audience= (400 invalid_audience) → home site (GET answers 200
 * with offer false and reason off_home_site — the one exception to the 404 rule, because /tools and
 * the manufacturer portal are served there too; POST and DELETE stay 404) → the vendor origin check
 * (A8: only a vendor write, 403 unless the Origin is one of the home tenant's own origins or a
 * local dev host) → the account of that audience (401) → the method's steps.
 *
 * Not an operator route: no platform guard, so the admin-route census does not move. One identity
 * pool per call (SPEC §2 decision 2): `audience` selects it and absent means `user`. The offer is
 * derived on every call by surveyOfferState and never stored (A9's read order); this file only
 * turns it into the view, or refuses the write when the offer is closed (A2's invitation reasons —
 * `invited` and `do_not_recontact` — are in NOT_OFFERED). Logs exactly { event, requestId,
 * errorName }.
 */
import type { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { isLocalDevOrigin } from "@/lib/api/local-dev-origin";
import { resolveTenant } from "@/lib/api/tenant";
import { tenantAllowedOrigins, tenantSiteHost } from "@/lib/api/tenant-hosts";
import { activeConsentText, INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { needsSurveySet } from "@/lib/interviews/content/question-bank";
import { surveyOfferState, withdrawSurvey, type SurveyOfferState } from "@/lib/interviews/needs-survey";
import {
  NEEDS_SURVEY_ROLE_CHOICES, needsSurveyAudienceSchema, needsSurveySubmitSchema,
  type NeedsSurveyAudience, type NeedsSurveyOfferReason, type NeedsSurveyView,
} from "@/lib/interviews/needs-survey-bodies";
import { submitSurvey } from "@/lib/interviews/needs-survey-writer";
import { resolveSurveyAccount, type SurveyAccount } from "@/lib/interviews/respondent-access";
import { respondentRefusal } from "@/lib/interviews/respondent-route";
import {
  interviewRouteEnv, refuseOffHomeSite, type InterviewRouteEnv,
} from "@/lib/interviews/route-context";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";
import { respondentWithdrawSchema } from "@/lib/interviews/withdrawal-bodies";

export const dynamic = "force-dynamic";
const STANDARD = "EBATT-723";

interface SurveyCaller {
  env: InterviewRouteEnv; account: SurveyAccount; audience: NeedsSurveyAudience;
  requestId: string; startTime: number;
}

function surveyView(
  audience: NeedsSurveyAudience, state: Pick<SurveyOfferState, "offer" | "reason" | "respondent">,
): NeedsSurveyView {
  const set = state.offer ? needsSurveySet() : null;
  return {
    audience, offer: state.offer, reason: state.reason,
    answered: state.respondent?.status === "active",
    setVersion: set?.version ?? null,
    questions: set ? set.questions.map(({ id, order, rev, text, answerKind }) => ({ id, order, rev, text, answerKind })) : [],
    choices: set ? { roles: NEEDS_SURVEY_ROLE_CHOICES, sectors: INTERVIEW_SECTORS } : null,
    consentText: set ? activeConsentText() : null,
  };
}

/**
 * A8: a vendor write is accepted only from the home tenant's own origins (or a local dev host, the
 * rule authenticateRequest applies on the user path). No Origin header (a non-browser caller) passes.
 */
async function refuseForeignOrigin(
  request: NextRequest, env: InterviewRouteEnv, requestId: string,
): Promise<Response | null> {
  const origin = request.headers.get("Origin");
  if (origin === null) return null;
  const tenant = await resolveTenant(request, env);
  if (tenantAllowedOrigins(tenant).includes(origin)
    || isLocalDevOrigin(origin, request.headers.get("Host"))) {
    return null;
  }
  return apiError("authorization_error", `Survey writes are only available from ${tenantSiteHost(tenant)}.`, {
    status: 403, requestId, details: { code: "origin_refused" },
  });
}

/** The chain in the header. `offSiteOffer` is true for GET only. */
async function resolveSurveyCaller(
  request: NextRequest, requestId: string, startTime: number, offSiteOffer: boolean,
): Promise<SurveyCaller | Response> {
  const env = interviewRouteEnv(requestId);
  if (env instanceof Response) return env;
  const audience = needsSurveyAudienceSchema.safeParse(request.nextUrl.searchParams.get("audience") ?? undefined);
  if (!audience.success) return respondentRefusal(requestId, 400, "invalid_audience", "audience is user or vendor");
  const offHome = await refuseOffHomeSite(request, env, requestId);
  if (offHome) {
    if (!offSiteOffer) return offHome;
    const view = surveyView(audience.data, { offer: false, reason: "off_home_site", respondent: null });
    return apiSuccess(view, { standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  }
  if (!offSiteOffer && audience.data === "vendor") {
    const foreign = await refuseForeignOrigin(request, env, requestId);
    if (foreign) return foreign;
  }
  const outcome = await resolveSurveyAccount(request, env, audience.data);
  if (outcome.kind === "refused") {
    return apiError("authentication_error", outcome.message, { status: outcome.status, requestId, details: { code: outcome.code } });
  }
  return { env, account: outcome.account, audience: audience.data, requestId, startTime };
}

async function withSurveyCaller(
  request: NextRequest, event: string, offSiteOffer: boolean,
  handle: (caller: SurveyCaller) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const startTime = performance.now();
  try {
    const caller = await resolveSurveyCaller(request, requestId, startTime, offSiteOffer);
    if (caller instanceof Response) return caller;
    return await handle(caller);
  } catch (error) {
    console.error(JSON.stringify({ event, requestId, errorName: error instanceof Error ? error.name : typeof error }));
    return apiError("internal_error", "An unexpected error occurred", { status: 500, requestId });
  }
}

function meta(caller: SurveyCaller, status?: number): { standard: string; requestId: string; responseTimeMs: number; status?: number } {
  return { standard: STANDARD, requestId: caller.requestId, responseTimeMs: Math.round(performance.now() - caller.startTime), status };
}

export async function GET(request: NextRequest): Promise<Response> {
  return withSurveyCaller(request, "needs_survey_get_error", true, async (caller) =>
    apiSuccess(surveyView(caller.audience, await surveyOfferState(caller.env.DB, caller.account)), meta(caller)));
}

const NOT_OFFERED: Readonly<Record<NeedsSurveyOfferReason, string>> = {
  off_home_site: "Not found",
  invited: "This address holds an interview invitation",
  do_not_recontact: "This address asked not to be contacted again",
  no_open_cohort: "The survey is not open",
  already_answered: "This account has already answered the survey",
  withdrawn: "This account withdrew its survey answers",
  gate_unconfirmed: "The survey is not open yet",
};

function notOffered(requestId: string, reason: NeedsSurveyOfferReason | null): Response {
  return respondentRefusal(requestId, 409, reason ?? "not_writable",
    reason ? NOT_OFFERED[reason] : "The survey could not be recorded");
}

export async function POST(request: NextRequest): Promise<Response> {
  return withSurveyCaller(request, "needs_survey_post_error", false, async (caller) => {
    let raw: unknown;
    try { raw = await request.json(); } catch (error) { void error; raw = undefined; }
    const parsed = needsSurveySubmitSchema.safeParse(raw);
    if (!parsed.success) {
      return respondentRefusal(caller.requestId, 400, "invalid_body", "Invalid survey body", { issues: parsed.error.issues });
    }
    if (parsed.data.consentTextVersion !== INTERVIEW_ACTIVE_CONSENT_VERSION) {
      return respondentRefusal(caller.requestId, 409, "consent_text_changed", "The consent notice has changed",
        { activeVersion: INTERVIEW_ACTIVE_CONSENT_VERSION });
    }
    const state = await surveyOfferState(caller.env.DB, caller.account);
    if (!state.offer || state.cohort === null) return notOffered(caller.requestId, state.reason);
    const outcome = await submitSurvey(caller.env.DB, caller.account, state.cohort, parsed.data.answers);
    if (outcome.kind === "not_writable") {
      return notOffered(caller.requestId, (await surveyOfferState(caller.env.DB, caller.account)).reason);
    }
    return apiSuccess(outcome.result, meta(caller, 201));
  });
}

export async function DELETE(request: NextRequest): Promise<Response> {
  return withSurveyCaller(request, "needs_survey_delete_error", false, async (caller) => {
    let raw: unknown;
    try { raw = await request.json(); } catch (error) { void error; raw = undefined; }
    if (!respondentWithdrawSchema.safeParse(raw).success) {
      return respondentRefusal(caller.requestId, 400, "invalid_body", "Confirm the withdrawal with { confirm: true }");
    }
    const outcome = await withdrawSurvey(caller.env.DB, caller.account);
    if (outcome.kind !== "withdrawn") {
      return respondentRefusal(caller.requestId, 404, "survey_response_not_found", "No survey answers to withdraw for this account");
    }
    return apiSuccess(outcome.result, meta(caller));
  });
}
