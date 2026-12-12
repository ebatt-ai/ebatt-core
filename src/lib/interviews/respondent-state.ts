/**
 * A respondent's own interview state and the GET /me view (EBATT-713 Sprint 4, SPEC §4.7, PRD §8
 * IC_S5). Reads, in this order: the `interview_respondents` row for the resolved invitation, its
 * current consent, its responses (`started_at, rowid`, A1) and their answers (oldest first). The
 * reads are sequential awaits, not `Promise.all`: §7 leaves the single-`db.batch` version as an
 * optimisation for later and this order is the contract.
 *
 * `meView` is an ALLOW-LIST: every field is named and mapped, never a row or a wider view spread, so
 * a column added later cannot leak to a respondent. It carries no `ai_summary`, no
 * `source_message_seqs`, no tag, no goal hypothesis and no invitation status, and `answers` is `[]`
 * once the stage is `complete` (PRD §8 IC_S5: no answer text after completion).
 *
 * Amendment A8: `progress.remaining` is `remainingQuestionIds`' output verbatim and `progress.total`
 * is `coreQuestionCount`, so the two may legitimately differ for a two-guide respondent. Nothing
 * here reconciles them, and a `complete` stage does not empty `remaining`.
 *
 * Nothing here logs: an answer text is the respondent's own words (amendment A3; `withRespondent`
 * owns the one error line). No Node builtin, no `SELECT *`, and no AI or tag module is imported.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { listAnswers } from "./answer-writer";
import { activeConsentText, type InterviewConsentText } from "./content/consent-texts";
import {
  getCurrentConsent, isConsentCurrent, RESPONDENT_MODES_ON_OFFER,
} from "./consent-queries";
import {
  coreQuestionCount, pinnedSets, remainingQuestionIds, respondentStage,
  type InterviewRespondentStage, type PinnedSet,
} from "./progress";
import type { RespondentInvitation } from "./respondent-access";
import { respondentBankView, type RespondentQuestion } from "./respondent-view";
import { listResponses } from "./response-queries";
import type {
  InterviewAnswer, InterviewConsent, InterviewRespondent, InterviewResponse,
} from "./response-types";
import {
  INTERVIEW_SECTORS, type InterviewAnswerDisposition, type InterviewChannelRole,
  type InterviewConsentMode, type InterviewRespondentSource, type InterviewRespondentStatus,
  type InterviewSector,
} from "./vocab";

/** Everything GET /me reads before it builds the view. `stage` and `remaining` are derived here. */
export interface RespondentState {
  invitation: RespondentInvitation;
  respondent: InterviewRespondent | null;
  consent: InterviewConsent | null;
  responses: InterviewResponse[];
  pinned: PinnedSet[];
  answers: InterviewAnswer[];
  stage: InterviewRespondentStage;
  remaining: string[];
}

/** An `interview_respondents` row as these statements return it. */
interface RespondentRow {
  id: string;
  invitation_id: string | null;
  cohort_id: string;
  source: string;
  user_id: string | null;
  manufacturer_user_id: string | null;
  email: string | null;
  person_name: string | null;
  organisation_name: string | null;
  role_title: string | null;
  channel_role: string | null;
  country: string | null;
  sectors_json: string | null;
  sector_other: string | null;
  status: string;
  withdrawn_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Served by the partial unique index `idx_interview_respondents_invitation` (migration 0100:86). */
const RESPONDENT_BY_INVITATION_SQL = `SELECT id, invitation_id, cohort_id, source, user_id,
       manufacturer_user_id, email, person_name, organisation_name, role_title, channel_role,
       country, sectors_json, sector_other, status, withdrawn_at, created_at, updated_at
  FROM interview_respondents WHERE invitation_id = ?1 LIMIT 1`;

/** Keeps only vocabulary members; a non-array or a malformed value reads as "none", never a 500. */
function parseSectors(json: string | null): InterviewSector[] | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    const sectors = INTERVIEW_SECTORS as readonly string[];
    return Array.isArray(value)
      ? value.filter((v): v is InterviewSector => typeof v === "string" && sectors.includes(v))
      : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** Row → record, the `toConsent` shape (consent-queries.ts:79-90): vocabulary columns cast. */
function toRespondent(row: RespondentRow): InterviewRespondent {
  return {
    id: row.id,
    invitationId: row.invitation_id,
    cohortId: row.cohort_id,
    source: row.source as InterviewRespondentSource,
    userId: row.user_id,
    manufacturerUserId: row.manufacturer_user_id,
    email: row.email,
    personName: row.person_name,
    organisationName: row.organisation_name,
    roleTitle: row.role_title,
    channelRole: row.channel_role as InterviewChannelRole | null,
    country: row.country,
    sectors: parseSectors(row.sectors_json),
    sectorOther: row.sector_other,
    status: row.status as InterviewRespondentStatus,
    withdrawnAt: row.withdrawn_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The interview_respondents row for this invitation (sectors parsed), or null. */
export async function getRespondentByInvitation(
  db: D1Database,
  invitationId: string,
): Promise<InterviewRespondent | null> {
  const row = await db
    .prepare(RESPONDENT_BY_INVITATION_SQL)
    .bind(invitationId)
    .first<RespondentRow>();
  return row ? toRespondent(row) : null;
}

/** Respondent → current consent → responses → answers, then stage and remaining. */
export async function loadRespondentState(
  db: D1Database,
  invitation: RespondentInvitation,
): Promise<RespondentState> {
  const respondent = await getRespondentByInvitation(db, invitation.id);
  const consent = respondent ? await getCurrentConsent(db, respondent.id) : null;
  const responses = respondent ? await listResponses(db, respondent.id) : [];
  const pinned = pinnedSets(responses);
  const answers = await listAnswers(db, responses.map((response) => response.id));
  return {
    invitation, respondent, consent, responses, pinned, answers,
    stage: respondentStage(consent, responses),
    remaining: remainingQuestionIds(pinned, answers),
  };
}

/** GET /me result. An allow-list: no ai_summary, no source seqs, no tag, no invitation status. */
export interface RespondentMeView {
  stage: InterviewRespondentStage;
  consent: {
    text: InterviewConsentText;                          // active version, with legalStatus
    accepted: { version: string; modes: InterviewConsentMode[]; acceptedAt: string } | null;
    current: boolean;
  };
  modesOnOffer: readonly InterviewConsentMode[];
  sectors: { options: readonly InterviewSector[]; picked: InterviewSector[]; other: string | null };
  profile: { organisationName: string | null; roleTitle: string | null; country: string | null };
  guides: {
    guideId: string;
    bankVersion: string;
    status: InterviewResponse["status"];
    questions: readonly RespondentQuestion[];
  }[];
  answers: {
    questionId: string;
    guideId: string;
    disposition: InterviewAnswerDisposition;
    answerText: string | null;
    structured: Record<string, unknown> | null;
    updatedAt: string;
  }[];
  progress: { total: number; remaining: string[] };
  completedAt: string | null;
  copyEmail: CopyEmailView | null;
  /** The completion reward's credits_granted at stage complete; null at every other stage. */
  completionRewardCredits: number | null;
}

/** EBATT-851: the completed response's copy@1 outcome, as the screen is allowed to see it. */
export interface CopyEmailView {
  status: "sent" | "failed";
  address: string | null;
}

/** The consent the respondent accepted, or null: version, modes and stamp only, never the row. */
function acceptedConsent(
  consent: InterviewConsent | null,
): RespondentMeView["consent"]["accepted"] {
  if (consent === null) return null;
  return {
    version: consent.consentTextVersion,
    modes: consent.modes,
    acceptedAt: consent.acceptedAt,
  };
}

/** One entry per pinned guide; questions come from the respondent view, never a spread of the set. */
function guideEntries(pinned: readonly PinnedSet[]): RespondentMeView["guides"] {
  return pinned.map((entry) => ({
    guideId: entry.set.guideId,
    bankVersion: entry.set.version,
    status: entry.status,
    questions: respondentBankView(entry.set).questions,
  }));
}

/**
 * `[]` at `complete` (PRD §8 IC_S5); otherwise one entry per answer whose response is pinned. An
 * answer whose response is unknown is DROPPED rather than emitted with `guideId: undefined` — the
 * read only ever asks for the pinned response ids, so that case cannot arise through this API.
 */
function answerEntries(state: RespondentState): RespondentMeView["answers"] {
  if (state.stage === "complete") return [];
  const guideByResponse = new Map(
    state.pinned.map((entry) => [entry.responseId, entry.set.guideId]),
  );
  return state.answers.flatMap((answer) => {
    const guideId = guideByResponse.get(answer.responseId);
    if (guideId === undefined) return [];
    return [{
      questionId: answer.questionId,
      guideId,
      disposition: answer.disposition,
      answerText: answer.answerText,
      structured: answer.structured,
      updatedAt: answer.updatedAt,
    }];
  });
}

/** The newest `completed_at` of the responses when the stage is `complete`, else null. */
function completedAt(state: RespondentState): string | null {
  if (state.stage !== "complete") return null;
  let newest: string | null = null;
  for (const response of state.responses) {
    if (response.completedAt !== null && (newest === null || response.completedAt > newest)) {
      newest = response.completedAt;
    }
  }
  return newest;
}

/** EBATT-851 §4.7: the first response carrying a copy@1 outcome, or null before any attempt. */
function copyEmailFromResponses(responses: readonly InterviewResponse[]): CopyEmailView | null {
  for (const response of responses) {
    if (response.copyEmailStatus === "sent" || response.copyEmailStatus === "failed") {
      return { status: response.copyEmailStatus, address: response.copyEmailAddress };
    }
  }
  return null;
}

/**
 * The view. `consent.text` is the active notice with `legalStatus: "draft"` (A10: never presented as
 * approved); `profile.organisationName` falls back to the invitation's before a respondent exists.
 */
export function meView(state: RespondentState): RespondentMeView {
  return {
    stage: state.stage,
    consent: {
      text: activeConsentText(),
      accepted: acceptedConsent(state.consent),
      current: isConsentCurrent(state.consent),
    },
    modesOnOffer: RESPONDENT_MODES_ON_OFFER,
    sectors: {
      options: INTERVIEW_SECTORS,
      picked: state.respondent?.sectors ?? [],
      other: state.respondent?.sectorOther ?? null,
    },
    profile: {
      organisationName: state.respondent?.organisationName ?? state.invitation.organisationName,
      roleTitle: state.respondent?.roleTitle ?? null,
      country: state.respondent?.country ?? null,
    },
    guides: guideEntries(state.pinned),
    answers: answerEntries(state),
    progress: { total: coreQuestionCount(state.pinned), remaining: state.remaining },
    completedAt: completedAt(state),
    copyEmail: state.stage === "complete" ? copyEmailFromResponses(state.responses) : null,
    completionRewardCredits: null,
  };
}
