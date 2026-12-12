/**
 * The interview console's review request library (EBATT-730, PRD §7.9, §8 IC_S12).
 *
 * One pure request builder per IC_S8, IC_S9 and IC_S10 call the console makes, plus the body and
 * label helpers the screens use, so the §8.A probe sends exactly what the forms send. operator-api.ts
 * re-exports this file whole below its IC_S12 builders anchor (that file was 307 lines on main at
 * 65370ed51, over the 300-line cap). Every import is a whole-statement relative `import type`, so
 * tsx loads this file without the @/ alias; operator-review-api.test.ts pins that. Tag types reach
 * this file only through generated/types.ts (EBATT-728 A4(e)), never from content/question-tags.
 */
import type { OperatorRequest } from "./operator-api";
import type {
  InterviewAnswer, ResponseDetail, ResponseListFilter, ReviewBody, ReviewResponseSummary,
} from "../../../generated/types";
import type { InterviewReview } from "./response-types";
import type {
  InterviewAnswerSource, InterviewCallMedium, InterviewCompletionBasis, InterviewPaymentForm,
  InterviewRespondentSource, InterviewResponseStatus,
} from "./vocab";

const REVIEW_API = "/api/v1/admin/interviews";

/** GET .../responses 200 (responses/route.ts:52-53; review-queries.ts:44-47). */
export interface ResponseListResult {
  responses: ReviewResponseSummary[];
  truncated: boolean;
  limit: number;
}

/** Mirrors REVIEW_LIST_LIMIT (review-queries.ts:14, a server module); a unit test pins equality. */
export const OPERATOR_RESPONSE_LIST_LIMIT = 200;

/** D2 copy (PROVISIONAL, A13): shown to an operator admin, who reads responses but cannot record on them. */
export const OPERATOR_RECORD_ROLE_NOTE =
  "You can read responses; recording a call, a verdict or an export needs the super_admin role.";

/** GET .../responses with only the filters given; an absent filter sends no parameter (route.ts:30-36). */
export function listResponsesRequest(filter: ResponseListFilter): OperatorRequest {
  const query = new URLSearchParams();
  if (filter.cohortId !== undefined) query.set("cohortId", filter.cohortId);
  if (filter.guideId !== undefined) query.set("guideId", filter.guideId);
  if (filter.status !== undefined) query.set("status", filter.status);
  const search = query.toString();
  return {
    path: `${REVIEW_API}/responses${search === "" ? "" : `?${search}`}`,
    init: { method: "GET" },
  };
}

/** One word per answer source; exhaustive, so a new source fails tsc. */
export const ANSWER_SOURCE_LABELS: Readonly<Record<InterviewAnswerSource, string>> = {
  form: "Form",
  ai: "AI interviewer",
  operator_entry: "Operator entry",
};

/** One word per response status; exhaustive, so a new status fails tsc. */
export const RESPONSE_STATUS_LABELS: Readonly<Record<InterviewResponseStatus, string>> = {
  in_progress: "In progress",
  complete: "Complete",
};

const responsePath = (id: string): string => `${REVIEW_API}/responses/${encodeURIComponent(id)}`;

/** GET .../responses/[id] 200 (responses/[id]/route.ts:29). */
export type ResponseDetailResult = ResponseDetail;

/** GET .../responses/[id]; the id is path-encoded. */
export function responseRequest(responseId: string): OperatorRequest {
  return { path: responsePath(responseId), init: { method: "GET" } };
}

/** How the respondent reached the cohort; exhaustive, so a new source fails tsc. */
export const RESPONDENT_SOURCE_LABELS: Readonly<Record<InterviewRespondentSource, string>> = {
  invitation: "Invitation",
  user_registration: "User registration",
  vendor_registration: "Vendor registration",
  operator_entry: "Operator entry",
};

/** Why the response counts as complete; exhaustive, so a new basis fails tsc. */
export const COMPLETION_BASIS_LABELS: Readonly<Record<InterviewCompletionBasis, string>> = {
  respondent_submitted: "Submitted by the respondent",
  operator_entry: "Operator entry",
};

/** PRD §6 Claim ↔ Effect (PROVISIONAL copy, A13): the only label under which aiSummary is ever shown. */
export const MODEL_SUMMARY_LABEL = "Model summary, not the respondent's words:";

/** A2 (PROVISIONAL copy, A13; EBATT-727 A11(j)): shown above the file list whenever it is non-empty. */
export const ARTEFACT_UNTRUSTED_NOTE =
  "Files come from respondents and are untrusted. A CSV, XLSX or DOCX file can carry spreadsheet formulas or macros; open it with editing and macros off.";

/** One row of the read: a pinned-set question (text non-null) or a stray answer (text null). */
export interface ResponseAnswerRow {
  questionId: string;
  text: string | null;
  tags: readonly string[];
  answer: InterviewAnswer | null;
}

/**
 * The pinned set's questions in the order the set lists them (the order the respondent saw; NOT
 * sorted by `order`, which restarts per group, bank-entry.ts:29-40), each with its answer or null,
 * then any answer whose question is not in the set. A null bank (NS, A6) yields only the stray rows.
 */
export function orderedAnswerRows(detail: Pick<ResponseDetail, "bank" | "answers">): ResponseAnswerRow[] {
  const byQuestion = new Map(detail.answers.map((answer) => [answer.questionId, answer]));
  const questions = detail.bank?.questions ?? [];
  const inSet = new Set(questions.map((question) => question.id));
  const rows: ResponseAnswerRow[] = questions.map((question) => ({
    questionId: question.id,
    text: question.text,
    tags: question.tags,
    answer: byQuestion.get(question.id) ?? null,
  }));
  for (const answer of detail.answers) {
    if (inSet.has(answer.questionId)) continue;
    rows.push({
      questionId: answer.questionId,
      text: null,
      tags: [],
      answer,
    });
  }
  return rows;
}

/** Bytes per kilobyte for the file list's size column. */
const BYTES_PER_KB = 1024;

/** A stored file's size in whole KB, rounded up so a non-empty file never reads "0 KB". */
export function artefactSizeLabel(sizeBytes: number): string {
  return `${Math.ceil(sizeBytes / BYTES_PER_KB).toLocaleString("en-GB")} KB`;
}

/** GET .../artefacts/[id]/download (download/route.ts:21-58); the screen uses the path as a link. */
export function artefactDownloadRequest(artefactId: string): OperatorRequest {
  return {
    path: `${REVIEW_API}/artefacts/${encodeURIComponent(artefactId)}/download`,
    init: { method: "GET" },
  };
}

/** Mirrors REVIEW_TEXT_MAX and REVIEW_SHORT_MAX (review-writer.ts:15-16); a unit test pins equality. */
export const OPERATOR_REVIEW_TEXT_MAX = 4_000;
export const OPERATOR_REVIEW_SHORT_MAX = 200;

/** PUT .../responses/[id]/review 200 (review/route.ts:36). */
export interface ReviewResult {
  review: InterviewReview;
}

/** The review form's state: every control is a string, "" meaning not given. */
export interface ReviewFormInput {
  callDate: string;
  callMedium: InterviewCallMedium | "";
  callNotes: string;
  closingPaymentForm: InterviewPaymentForm | "";
  closingNoNumber: string;
  surprised: string;
  modelChangeOccurred: "" | "yes" | "no";
  modelChangeNote: string;
}

/** The body to send, or the reason the form cannot be sent. */
export type ReviewFormOutcome = { ok: true; body: ReviewBody } | { ok: false; message: string };

/** A vocabulary value as an option label: "_" read as a space, the first letter capitalised. */
export function reviewOptionLabel(value: string): string {
  const spaced = value.split("_").join(" ");
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

/** Trimmed text, or null for blank: the server stores blank as NULL (review-writer.ts:30-36). */
const textOrNull = (value: string): string | null => (value.trim() === "" ? null : value.trim());

/** PUT .../responses/[id]/review with the JSON body; the id is path-encoded. */
export function reviewRequest(responseId: string, body: ReviewBody): OperatorRequest {
  return {
    path: `${responsePath(responseId)}/review`,
    init: {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  };
}

/** The stored review as form state; no review is the empty form. */
export function reviewFormInput(review: InterviewReview | null): ReviewFormInput {
  const flag = review?.modelChangeOccurred ?? null;
  return {
    callDate: review?.callHeldAt ?? "",
    callMedium: review?.callMedium ?? "",
    callNotes: review?.callNotes ?? "",
    closingPaymentForm: review?.closingPaymentForm ?? "",
    closingNoNumber: review?.closingNoNumber ?? "",
    surprised: review?.surprisedText ?? "",
    modelChangeOccurred: flag === null ? "" : flag ? "yes" : "no",
    modelChangeNote: review?.modelChangeNote ?? "",
  };
}

/** The call object, null for no call, or the reason the call fields cannot be sent. */
function callOf(input: ReviewFormInput): ReviewBody["call"] | string {
  const notes = textOrNull(input.callNotes);
  if (input.callDate === "" && input.callMedium === "") {
    return notes === null ? null : "Call notes need the call's date and how it was held.";
  }
  if (input.callDate === "") return "Give the date the call was held.";
  if (input.callMedium === "") return "Choose how the call was held.";
  return {
    heldAt: input.callDate,
    medium: input.callMedium,
    notes,
  };
}

/** The PUT body the form sends (review-writer.ts:38-49); blank text is sent as null. */
export function reviewFormBody(input: ReviewFormInput): ReviewFormOutcome {
  const call = callOf(input);
  if (typeof call === "string") return { ok: false, message: call };
  return {
    ok: true,
    body: {
      call,
      closingPaymentForm: input.closingPaymentForm === "" ? null : input.closingPaymentForm,
      closingNoNumber: textOrNull(input.closingNoNumber),
      surprised: textOrNull(input.surprised),
      modelChangeOccurred: input.modelChangeOccurred === "" ? null : input.modelChangeOccurred === "yes",
      modelChangeNote: textOrNull(input.modelChangeNote),
    },
  };
}

/** A4: the refusals after which the response read above is stale and is read again. */
const STALE_REFUSAL_CODES: readonly string[] = ["response_not_found", "response_not_complete"];

/** True for a refusal code meaning the shown response changed or went away (A4). */
export function isStaleRefusal(code: string | null): boolean {
  return code !== null && STALE_REFUSAL_CODES.includes(code);
}

/** A7: the review form's call-date `max`: the operator's local today, never later than the server's
 * UTC today + 1 limit (review-writer.ts:19-21). Duplicated from liveEntryLocalDate because this
 * module's imports are pinned to `import type` only (operator-review-api.test.ts:88-112). */
export function reviewCallDateMax(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** One plain operator sentence for every path reviewBodySchema (review-writer.ts:38-49) and
 * verdictBodySchema (verdict-queries.ts:23-32) can emit; the empty key is the root: a non-object
 * body or, under zod 4, an unknown top-level key. */
const REVIEW_FIELD_SENTENCES: Readonly<Record<string, string>> = {
  "": "Send the record as a JSON object.",
  call: "Give the call a date, how it was held and any notes.",
  "call.heldAt": "The call date cannot be in the future or invalid.",
  "call.medium": "Choose how the call was held.",
  "call.notes": "The call notes must be text, no longer than 4000 characters.",
  closingPaymentForm: "Choose a closing payment form.",
  closingNoNumber: "The closing no-number must be text, no longer than 200 characters.",
  surprised: "The surprised note must be text, no longer than 4000 characters.",
  modelChangeOccurred: "Choose whether the guide's model-change condition occurred.",
  modelChangeNote: "The model change note must be text, no longer than 4000 characters.",
  hypothesisId: "Give the goal hypothesis this verdict is for.",
  verdict: "Choose a verdict.",
  evidenceText: "Give the evidence for this verdict.",
  evidenceAnswerId: "The linked answer is not valid.",
  evidenceArtefactId: "Link one answer or one file, not both, and only this response's own.",
};

/** A refusal as shown: one plain sentence per named field path when every path maps, otherwise
 * today's `message: path, …` fallback. Never a typed value. */
export function reviewRefusalText(message: string, details: Readonly<Record<string, unknown>>): string {
  const named = Array.isArray(details.fields) ? details.fields : [];
  const fields = [...new Set(named.filter((item): item is string => typeof item === "string"))];
  if (fields.length === 0) return message;
  const sentences: ReadonlyArray<string | undefined> = fields.map((path) => REVIEW_FIELD_SENTENCES[path]);
  if (sentences.every((sentence) => sentence !== undefined)) {
    return [...new Set(sentences)].join(" ");
  }
  return `${message}: ${fields.join(", ")}`;
}
