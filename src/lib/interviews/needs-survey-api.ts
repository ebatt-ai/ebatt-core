/**
 * The registration survey's request library (EBATT-723 Sprint 3). One pure builder per call of
 * /api/v1/interviews/needs-survey, so the §8.A probe sends exactly what NeedsSurveyCard sends.
 * Client-safe and tsx-loadable: the one runtime import is the sibling interview-api.ts (relative,
 * no `@/` alias); everything else is a whole-statement `import type` (interview-api.ts:1-10).
 */
import { sendInterviewRequest } from "./interview-api";
import type { InterviewCall, InterviewRequest } from "./interview-api";
import type {
  NeedsSurveyAnswer, NeedsSurveyAudience, NeedsSurveyRoleChoice, NeedsSurveySubmitBody,
  NeedsSurveySubmitResult, NeedsSurveyView,
} from "./needs-survey-bodies";
import type { InterviewSector } from "./vocab";
import type { RespondentWithdrawBody, WithdrawalResult } from "./withdrawal-bodies";

export const NEEDS_SURVEY_PATH = "/api/v1/interviews/needs-survey";
const JSON_HEADERS = { "content-type": "application/json" } as const;
const TEXT_IDS = ["NS.03", "NS.04", "NS.05"] as const;

function surveyPath(audience: NeedsSurveyAudience): string {
  return `${NEEDS_SURVEY_PATH}?audience=${audience}`;
}

export function needsSurveyOfferRequest(audience: NeedsSurveyAudience): InterviewRequest {
  return { path: surveyPath(audience), init: { method: "GET" } };
}

export function needsSurveySubmitRequest(audience: NeedsSurveyAudience, body: NeedsSurveySubmitBody): InterviewRequest {
  return { path: surveyPath(audience), init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

export function needsSurveyWithdrawRequest(audience: NeedsSurveyAudience): InterviewRequest {
  const body: RespondentWithdrawBody = { confirm: true };
  return { path: surveyPath(audience), init: { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

/** What the card's fields hold; blank text means "not answered". */
export interface NeedsSurveyDraft {
  role: NeedsSurveyRoleChoice | null;
  roleOther: string;
  sectors: readonly InterviewSector[];
  sectorOther: string;
  texts: Readonly<Record<(typeof TEXT_IDS)[number], string>>;
}

export const EMPTY_NEEDS_SURVEY_DRAFT: NeedsSurveyDraft = {
  role: null, roleOther: "", sectors: [], sectorOther: "", texts: { "NS.03": "", "NS.04": "", "NS.05": "" },
};

function otherField(value: string): { other?: string } {
  return value.trim() === "" ? {} : { other: value };
}

/** The POST body the card sends: unanswered questions omitted, text sent as typed. */
export function needsSurveySubmitBody(consentTextVersion: string, draft: NeedsSurveyDraft): NeedsSurveySubmitBody {
  const answers: NeedsSurveyAnswer[] = [];
  if (draft.role !== null) answers.push({ questionId: "NS.01", role: draft.role, ...otherField(draft.roleOther) });
  if (draft.sectors.length > 0 || draft.sectorOther.trim() !== "") {
    answers.push({ questionId: "NS.02", sectors: [...new Set(draft.sectors)], ...otherField(draft.sectorOther) });
  }
  for (const id of TEXT_IDS) {
    if (draft.texts[id].trim() !== "") answers.push({ questionId: id, text: draft.texts[id] });
  }
  return { consentTextVersion, answers };
}

export { sendInterviewRequest as sendNeedsSurveyRequest };
export type NeedsSurveyOfferCall = InterviewCall<NeedsSurveyView>;
export type NeedsSurveySubmitCall = InterviewCall<NeedsSurveySubmitResult>;
export type NeedsSurveyWithdrawCall = InterviewCall<WithdrawalResult>;
