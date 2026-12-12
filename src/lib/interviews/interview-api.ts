/**
 * The `/interview` screen's request library (EBATT-716 Sprint 1, SPEC §4.1).
 *
 * One pure request builder per IC_S5 call, plus the body builders the consent and question steps
 * use, so the §8.A probe sends exactly the requests the screen sends. Client-safe: no server-only
 * module is imported, and every import below is a whole-statement `import type`, so tsx can load
 * this file without resolving the `@/` alias (SPEC §2; precedent
 * `src/lib/dc-systems/publisher-console-client.ts:1-10`). Adding one runtime import breaks the
 * probe, which is why a unit test pins the rule.
 *
 * `sendInterviewRequest` never throws: a network failure is status 0 and an unreadable body is the
 * fallback message, so a caller shows the server's own words rather than a stack trace.
 */
import type { RespondentMeView } from "./respondent-state";
import type {
  RespondentAnswerBody, RespondentAnswerResult, RespondentCompleteResult,
  RespondentStartBody, RespondentStartResult,
} from "./respondent-bodies";
import type { InterviewBankGuideId } from "./content/bank-entry";
import type { InterviewConsentMode, InterviewSector } from "./vocab";
import type { RespondentWithdrawBody, WithdrawalResult } from "./withdrawal-bodies";
import type {
  ArtefactDeleteBody, ArtefactDeleteResult, ArtefactListResult, RespondentArtefactView,
} from "./artefact-bodies";

/** The interview page path (SPEC §4.1). */
export const INTERVIEW_PAGE_PATH = "/interview";
export const INTERVIEW_ME_PATH = "/api/v1/interviews/me";
export const INTERVIEW_ANSWERS_PATH = "/api/v1/interviews/me/answers";
export const INTERVIEW_COMPLETE_PATH = "/api/v1/interviews/me/complete";
export const INTERVIEW_WITHDRAW_PATH = "/api/v1/interviews/me/withdraw";
export const INTERVIEW_ARTEFACTS_PATH = "/api/v1/interviews/me/artefacts";
/** Mirrors ANSWER_TEXT_MAX_CHARS (answer-writer.ts:35, a server module); a unit test pins equality. */
export const INTERVIEW_ANSWER_MAX_CHARS = 10_000;
/** Mirror INTERVIEW_ARTEFACT_MAX_BYTES and INTERVIEW_ARTEFACT_ACCEPT (artefact-files.ts); a test pins both. */
export const INTERVIEW_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const INTERVIEW_UPLOAD_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.docx";

/** One request exactly as the screen sends it; the probe prefixes BASE_URL and adds a cookie. */
export interface InterviewRequest {
  path: string;
  init: RequestInit;
}

export type InterviewCall<T> =
  | { ok: true; status: number; result: T }
  | { ok: false; status: number; code: string | null; message: string; details: Readonly<Record<string, unknown>> };

const JSON_HEADERS = { "content-type": "application/json" } as const;
/** A thrown fetch: the browser reported no outcome at all. */
const NETWORK_MESSAGE = "The connection failed. Check your connection and try again.";
/** A refusal with no readable message: never invented from the status alone. */
const FALLBACK_MESSAGE = "The request failed. Reload the page and try again.";

export function meRequest(): InterviewRequest {
  return { path: INTERVIEW_ME_PATH, init: { method: "GET" } };
}

export function startRequest(body: RespondentStartBody): InterviewRequest {
  return { path: INTERVIEW_ME_PATH, init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

export function answerRequest(body: RespondentAnswerBody): InterviewRequest {
  return { path: INTERVIEW_ANSWERS_PATH, init: { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

/** No body: the route reads none (me/complete/route.ts header). */
export function completeRequest(): InterviewRequest {
  return { path: INTERVIEW_COMPLETE_PATH, init: { method: "POST" } };
}

/** The confirmation the route requires; the panel sends it only after "Confirm withdrawal". */
export function withdrawRequest(): InterviewRequest {
  const body: RespondentWithdrawBody = { confirm: true };
  return {
    path: INTERVIEW_WITHDRAW_PATH,
    init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) },
  };
}

/** One file the panel sends; `questionId` is null on the review screen. */
export interface ArtefactUploadInput {
  file: Blob;
  fileName: string;
  questionId: string | null;
  description: string;
}

export function artefactsRequest(): InterviewRequest {
  return { path: INTERVIEW_ARTEFACTS_PATH, init: { method: "GET" } };
}

/**
 * The multipart POST the panel sends; a blank description and a null question are omitted.
 * Call only after the respondent ticked the share confirmation; the route refuses an upload
 * without it (A6).
 */
export function artefactUploadRequest(input: ArtefactUploadInput): InterviewRequest {
  const form = new FormData();
  form.append("file", input.file, input.fileName);
  if (input.questionId !== null) form.append("questionId", input.questionId);
  const description = input.description.trim();
  if (description !== "") form.append("description", description);
  form.append("confirmShare", "true");
  return { path: INTERVIEW_ARTEFACTS_PATH, init: { method: "POST", body: form } };
}

export function artefactDeleteRequest(artefactId: string): InterviewRequest {
  const body: ArtefactDeleteBody = { artefactId };
  return { path: INTERVIEW_ARTEFACTS_PATH, init: { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

export interface StartInput {
  consentTextVersion: string;
  modes: readonly InterviewConsentMode[];
  sectors: readonly InterviewSector[];
  sectorOther: string;
}

/** The POST /me body the sector step sends: sectors de-duplicated, a blank "other" omitted. */
export function startBody(input: StartInput): RespondentStartBody {
  const other = input.sectorOther.trim();
  return {
    consentTextVersion: input.consentTextVersion,
    modes: [...input.modes],
    sectors: [...new Set(input.sectors)],
    ...(other === "" ? {} : { sectorOther: other }),
  };
}

/** The two dispositions that carry no text (answer-writer's `answer_not_allowed` rule). */
export type NoTextDisposition = "declined" | "not_applicable";

/**
 * The PUT body for a no-text disposition. Same cast as `answerBody`: GET /me's guides are pinned
 * bank sets. No `answerText` key, so `formAnswerProblem` accepts it.
 */
export function skipBody(
  guideId: string,
  questionId: string,
  disposition: NoTextDisposition,
): RespondentAnswerBody {
  const guide = guideId as InterviewBankGuideId;
  return { questionId, disposition, guideId: guide };
}

/**
 * The PUT body one screen sends. `text === null` is a no-text disposition ("prefer not to say",
 * declined); otherwise the text is sent word for word, never trimmed. `guideId` is always sent (A8).
 * The cast follows me/complete/route.ts:59: GET /me's guides are pinned bank sets.
 */
export function answerBody(guideId: string, questionId: string, text: string | null): RespondentAnswerBody {
  return text === null
    ? skipBody(guideId, questionId, "declined")
    : { questionId, disposition: "answered", answerText: text, guideId: guideId as InterviewBankGuideId };
}

/** A parsed envelope is a JSON object; anything else is treated as no body at all. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The response body as an object, or null when it is not JSON (a 502 HTML page, an empty 204). */
async function readEnvelope(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await res.json();
    return isRecord(value) ? value : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** fetch + envelope parse; never throws. A network failure is status 0. */
export async function sendInterviewRequest<T>(request: InterviewRequest): Promise<InterviewCall<T>> {
  let res: Response;
  try {
    res = await fetch(request.path, { credentials: "same-origin", cache: "no-store", ...request.init });
  } catch (error) {
    void error;
    return { ok: false, status: 0, code: null, message: NETWORK_MESSAGE, details: {} };
  }
  const body = await readEnvelope(res);
  if (res.ok && body?.success === true && body.result !== undefined) {
    return { ok: true, status: res.status, result: body.result as T };
  }
  const failure = isRecord(body?.error) ? body.error : {};
  const details = isRecord(failure.details) ? failure.details : {};
  return {
    ok: false,
    status: res.status,
    code: typeof details.code === "string" ? details.code : null,
    message: typeof failure.message === "string" ? failure.message : FALLBACK_MESSAGE,
    details,
  };
}

export type MeCall = InterviewCall<RespondentMeView>;
export type StartCall = InterviewCall<RespondentStartResult>;
export type AnswerCall = InterviewCall<RespondentAnswerResult>;
export type CompleteCall = InterviewCall<RespondentCompleteResult>;
export type WithdrawCall = InterviewCall<WithdrawalResult>;
export type ArtefactListCall = InterviewCall<ArtefactListResult>;
export type ArtefactUploadCall = InterviewCall<RespondentArtefactView>;
export type ArtefactDeleteCall = InterviewCall<ArtefactDeleteResult>;
