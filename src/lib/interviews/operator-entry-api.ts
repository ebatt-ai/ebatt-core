/**
 * The console's live-entry request library (EBATT-731 Sprints 1-4, PRD §7.9, §8 IC_S13).
 *
 * The builders for the two calls LiveEntryForm makes that operator-api.ts does not already hold (the
 * bank read and EBATT-726's POST .../responses), the drafts the form edits, and the helper that turns
 * the drafts into the exact body, so the §8.A probe sends what the form sends. operator-api.ts
 * re-exports this file whole below its IC_S13 builders anchor (that file was 307 lines at 0b227d077,
 * over the 300-line cap; EBATT-730 did the same for IC_S12). Every import is a whole-statement
 * relative `import type`, so tsx loads this file without the @/ alias; operator-entry-api.test.ts
 * pins that. Every exported name carries liveEntry/LiveEntry/LIVE_ENTRY_ (D6). Nothing here logs.
 */
import type { GateViewConsentText, OperatorRequest } from "./operator-api";
import type { OperatorEntryInput, OperatorEntryResult, OperatorNoticeGiven } from "./operator-entry";
import type { RespondentBankView, RespondentQuestion } from "./respondent-view";
import type {
  InterviewAnswerDisposition, InterviewCallMedium, InterviewChannelRole, InterviewNoticeGivenMethod,
  InterviewSector,
} from "./vocab";

const LIVE_ENTRY_PATH = "/api/v1/admin/interviews/responses";
const LIVE_ENTRY_BANK_PATH = "/api/v1/admin/interviews/bank";

/** Mirror PROFILE_TEXT_MAX_CHARS (respondent-bodies.ts:33), PRESENT_NAMES_MAX (operator-entry-schema.ts:20)
 *  and ANSWER_TEXT_MAX_CHARS (answer-writer.ts:35), all server modules; a test pins each. */
export const LIVE_ENTRY_TEXT_MAX = 200;
export const LIVE_ENTRY_PRESENT_MAX = 10;
export const LIVE_ENTRY_ANSWER_MAX = 10_000;

/**
 * Mirrors INTERVIEW_LIVE_ENTRY_CONSENT_VERSION (content/consent-texts.ts, a content module the
 * console may not import at runtime: operator-console-architecture.test.ts). A unit test pins the
 * equality. Live entry always cites the live notice variant, never the respondent's active version.
 */
export const LIVE_ENTRY_CONSENT_VERSION = "consent@2-live";

export type LiveEntryBody = OperatorEntryInput;
export type LiveEntryResult = OperatorEntryResult;
export type LiveEntryGuideId = OperatorEntryInput["guideId"];
export type LiveEntryBank = RespondentBankView;
export type LiveEntryQuestion = RespondentQuestion;

/** The respondent half as typed (LiveEntryRespondent.tsx); null is "not chosen yet". */
export interface LiveEntryRespondentDraft {
  personName: string;
  organisationName: string;
  /** C3: optional address the respondent's copy is emailed to; blank sends nothing. */
  email: string;
  channelRole: InterviewChannelRole | null;
  sectors: InterviewSector[];
  /** A5: the optional "Other sector" text; it alone satisfies the sector rule. */
  sectorOther: string;
  date: string;
  medium: InterviewCallMedium | null;
  presentNames: string;
  /** C5: how the live consent notice was given; null is "not chosen yet". */
  noticeGivenMethod: InterviewNoticeGivenMethod | null;
  /** C5: the operator's calendar date for the notice (YYYY-MM-DD). */
  noticeGivenDate: string;
  attested: boolean;
}

/** One question as typed; a null disposition is left out of the body (D5). */
export interface LiveEntryAnswerDraft {
  disposition: InterviewAnswerDisposition | null;
  text: string;
}

/** The A2 attestation; the live variant is always named (C1), and C5's method/date are referenced. */
export function liveEntryAttestationText(): string {
  return "I attest that this person agreed to this interview being recorded under consent notice "
    + `${LIVE_ENTRY_CONSENT_VERSION}, and that I gave them that notice by the method and on the date `
    + "recorded above. The consent is recorded as attested by the operator; "
    + "the person did not give it in the product.";
}

export const LIVE_ENTRY_DISPOSITION_LABELS: Readonly<Record<InterviewAnswerDisposition, string>> = {
  answered: "Answered",
  declined: "Declined (prefer not to say)",
  not_applicable: "Not applicable",
};

export function emptyLiveEntryRespondent(): LiveEntryRespondentDraft {
  return {
    personName: "",
    organisationName: "",
    email: "",
    channelRole: null,
    sectors: [],
    sectorOther: "",
    date: "",
    medium: null,
    presentNames: "",
    noticeGivenMethod: null,
    noticeGivenDate: "",
    attested: false,
  };
}

/** GET .../bank, the tag-free view (D2); the route's query is .strict(), so no other key (bank/route.ts:22-28). */
export function liveEntryBankRequest(guideId: LiveEntryGuideId): OperatorRequest {
  const query = new URLSearchParams({ guide: guideId, view: "respondent" });
  return { path: `${LIVE_ENTRY_BANK_PATH}?${query.toString()}`, init: { method: "GET" } };
}

/** POST .../responses (responses/route.ts:89-114); 201 is the only success. */
export function liveEntryRequest(body: LiveEntryBody): OperatorRequest {
  return {
    path: LIVE_ENTRY_PATH,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  };
}

export interface LiveEntryBodyInput {
  cohortId: string;
  guideId: LiveEntryGuideId;
  consentTextVersion: string;
  /** A5: the form's local date as YYYY-MM-DD; a later interview date is refused. */
  today: string;
  respondent: LiveEntryRespondentDraft;
  /** The bank view's question ids, in its order; the body's answers follow it. */
  questionIds: readonly string[];
  answers: Readonly<Record<string, LiveEntryAnswerDraft>>;
}

export type LiveEntryBodyOutcome =
  | { ok: true; body: LiveEntryBody }
  | { ok: false; message: string };

type LiveEntryRespondentOutcome =
  | {
    ok: true; respondent: LiveEntryBody["respondent"]; interview: LiveEntryBody["interview"];
    noticeGiven: OperatorNoticeGiven;
  }
  | { ok: false; message: string };

/** One name per line, trimmed, blank lines dropped. */
function presentNameList(text: string): string[] {
  return text.split("\n").map((name) => name.trim()).filter((name) => name !== "");
}

/** Answered rows carry trimmed text; declined/not-applicable carry no answerText key; null is left out. */
function liveEntryAnswerRows(
  questionIds: readonly string[], answers: Readonly<Record<string, LiveEntryAnswerDraft>>,
): LiveEntryBody["answers"] {
  return questionIds.flatMap((questionId) => {
    const draft = answers[questionId];
    if (draft === undefined || draft.disposition === null) return [];
    return [draft.disposition === "answered"
      ? { questionId, disposition: draft.disposition, answerText: draft.text.trim() }
      : { questionId, disposition: draft.disposition }];
  });
}

/**
 * The respondent and interview halves, or the first form-owned field still missing or out of range
 * (D5, A5), in a fixed order so a test has one answer. Blank optional texts are omitted, never sent
 * as "" or undefined (operator-entry-schema.ts:27 refuses an empty string).
 */
function liveEntryRespondentPart(draft: LiveEntryRespondentDraft, today: string): LiveEntryRespondentOutcome {
  const personName = draft.personName.trim();
  const organisationName = draft.organisationName.trim();
  const sectorOther = draft.sectorOther.trim();
  const presentNames = presentNameList(draft.presentNames);
  if (!draft.attested) return { ok: false, message: "Tick the attestation before recording." };
  if (draft.channelRole === null) return { ok: false, message: "Choose the person's channel role." };
  if (draft.sectors.length === 0 && sectorOther === "") {
    return { ok: false, message: "Choose at least one sector or name another." };
  }
  if (draft.date === "") return { ok: false, message: "Enter the date of the interview." };
  if (draft.date > today) return { ok: false, message: "The interview date cannot be after today." };
  if (draft.medium === null) return { ok: false, message: "Choose how the interview was held." };
  if (presentNames.length === 0) return { ok: false, message: "Name at least one person who was present." };
  if (presentNames.length > LIVE_ENTRY_PRESENT_MAX) {
    return { ok: false, message: `Name at most ${LIVE_ENTRY_PRESENT_MAX} people who were present.` };
  }
  const texts = [personName, organisationName, sectorOther, ...presentNames];
  if (texts.some((text) => text.length > LIVE_ENTRY_TEXT_MAX)) {
    return { ok: false, message: `Each name and the other sector are at most ${LIVE_ENTRY_TEXT_MAX} characters.` };
  }
  const email = draft.email.trim().toLowerCase();
  if (email !== "" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, message: "The email address is not valid." };
  }
  if (draft.noticeGivenMethod === null) {
    return { ok: false, message: "Choose how you gave the consent notice." };
  }
  if (draft.noticeGivenDate === "") {
    return { ok: false, message: "Enter the date you gave the consent notice." };
  }
  if (draft.noticeGivenDate > today) {
    return { ok: false, message: "The notice date cannot be after today." };
  }
  return {
    ok: true,
    respondent: {
      channelRole: draft.channelRole,
      sectors: [...draft.sectors],
      ...(sectorOther === "" ? {} : { sectorOther }),
      ...(personName === "" ? {} : { personName }),
      ...(organisationName === "" ? {} : { organisationName }),
      ...(email === "" ? {} : { email }),
    },
    interview: {
      date: draft.date,
      medium: draft.medium,
      presentNames,
    },
    noticeGiven: { method: draft.noticeGivenMethod, date: draft.noticeGivenDate },
  };
}

/** The form's body, or the first form-owned refusal (D5, A5); zero dispositions is refused last. */
export function liveEntryBody(input: LiveEntryBodyInput): LiveEntryBodyOutcome {
  const part = liveEntryRespondentPart(input.respondent, input.today);
  if (!part.ok) return part;
  const answers = liveEntryAnswerRows(input.questionIds, input.answers);
  if (answers.length === 0) return { ok: false, message: "Record a disposition for at least one question." };
  return {
    ok: true,
    body: {
      cohortId: input.cohortId,
      guideId: input.guideId,
      consentTextVersion: input.consentTextVersion,
      consentAttested: true,
      noticeGiven: part.noticeGiven,
      respondent: part.respondent,
      interview: part.interview,
      answers,
    },
  };
}

/** A vocabulary value as the console shows it: underscores become spaces; no label map is invented. */
export function liveEntryVocabLabel(value: string): string {
  return value.split("_").join(" ");
}

/** A5: the operator's local calendar date as YYYY-MM-DD: the form's `today` and the date input's max. */
export function liveEntryLocalDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** A2 (PRD §6): the sentence shown above the attestation while the notice is not approved; else null. */
export function liveEntryConsentNoticeText(consentText: GateViewConsentText): string | null {
  if (consentText.legalStatus === "approved") return null;
  return `This entry records consent notice ${consentText.version}. `
    + "Its wording is a draft, not approved by legal review.";
}

/** The strings of a list the server sent in error.details, or none; anything else in it is dropped. */
function liveEntryDetailStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** A5: one plain sentence for every field path operatorEntrySchema (operator-entry-schema.ts:56-82)
 * can emit; the empty key is the root: a non-object body or, under zod 4, an unknown top-level key. */
const LIVE_ENTRY_FIELD_SENTENCES: Readonly<Record<string, string>> = {
  "": "Send the entry as a JSON object.",
  cohortId: "Choose the cohort.",
  guideId: "Choose the guide.",
  consentTextVersion: "The consent notice version is missing or too long.",
  consentAttested: "Tick the consent attestation.",
  noticeGiven: "Check how and when you gave the consent notice.",
  "noticeGiven.method": "Choose how you gave the consent notice.",
  "noticeGiven.date": "The notice date cannot be in the future or invalid.",
  respondent: "Check the respondent details.",
  "respondent.channelRole": "Choose the respondent's channel role.",
  "respondent.sectors": "Name at least one sector or the other sector.",
  "respondent.sectorOther": "The other sector must be text.",
  "respondent.personName": "The person's name must be text.",
  "respondent.organisationName": "The organisation's name must be text.",
  "respondent.email": "The email address is not valid.",
  "respondent.roleTitle": "The role title must be text.",
  "respondent.country": "The country must be text.",
  interview: "Check the interview details.",
  "interview.date": "The interview date cannot be in the future or invalid.",
  "interview.medium": "Choose how the interview was held.",
  "interview.presentNames": "Name at least one person present.",
  answers: "Check the answers you sent.",
};

/** The sentence for one field path, cut at its first list index; null when the key is not mapped. */
function liveEntryFieldSentence(path: string): string | null {
  const segments = path.split(".");
  const index = segments.findIndex((segment) => /^\d+$/.test(segment));
  const key = (index === -1 ? segments : segments.slice(0, index)).join(".");
  return LIVE_ENTRY_FIELD_SENTENCES[key] ?? null;
}

/**
 * A refusal as shown: the server's message, then the question ids an answer-rule 400 names
 * (operator-entry.ts:134-157) or one sentence per field an invalid_body 400 names
 * (review-route.ts:35), each once. Never a typed value; an unmapped path reads "another field".
 */
export function liveEntryRefusalText(message: string, details: Readonly<Record<string, unknown>>): string {
  const questionIds = liveEntryDetailStrings(details.questionIds);
  const fields = [...new Set(liveEntryDetailStrings(details.fields))];
  if (questionIds.length > 0) {
    return `${message}: ${[...new Set([...questionIds, ...fields])].join(", ")}`;
  }
  if (fields.length === 0) return message;
  const sentences = fields.map(liveEntryFieldSentence);
  if (sentences.every((sentence) => sentence !== null)) {
    return [...new Set(sentences)].join(" ");
  }
  const items = [...new Set(fields.map((path) => liveEntryFieldSentence(path) ?? "another field"))];
  return `${message}: ${items.join(", ")}`;
}

/** Shown only after a 201 (Claim ↔ Effect); every figure is read back from the server's result. */
export function liveEntryRecordedText(result: LiveEntryResult): string {
  return `Recorded: ${result.answerCount} answers to guide ${result.guideId} (${result.bankVersion}). `
    + "Consent is recorded as attested by the operator, not given by the respondent.";
}
