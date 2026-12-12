/**
 * EBATT-544 (#1125): what a failed extraction may say. The provider's own error text (e.g.
 * "invalid x-api-key") goes to the Worker log only; callers store and show a neutral message
 * with one of these codes, which are this module's vocabulary, never the provider's.
 * EBATT-777 (A1): each code maps to one eBatt sentence (`FAILURE_SENTENCES`), the only failure text the page shows.
 */

/** Why an extraction or a chat turn failed: the provider's HTTP status, or the document itself. */
export type ExtractionFailureCode =
  | 'provider_auth'
  | 'provider_rate_limit'
  | 'provider_unavailable'
  | 'provider_rejected'
  | 'document_unreadable'
  | 'unknown';

/** EBATT-777 (A1): the one sentence the page shows for each code. eBatt's words, never the provider's (#1125). */
export const FAILURE_SENTENCES: Readonly<Record<ExtractionFailureCode, string>> = {
  provider_auth:
    "eBatt's AI service is misconfigured, so this request could not be processed. The fault is on eBatt's side, not in your document or message.",
  provider_rate_limit: "eBatt's AI service is receiving too many requests. Wait a minute and try again.",
  provider_unavailable: "eBatt's AI service is temporarily unavailable. Try again in a few minutes.",
  provider_rejected:
    "eBatt's AI service did not accept this request. A very large document or a long conversation is one cause, so try a smaller file or a new conversation; if that also fails, the fault is on eBatt's side.",
  document_unreadable:
    'This document could not be read. Upload a PDF, DOCX, PNG, JPG, WEBP or CSV file without password protection.',
  unknown: 'eBatt could not complete this request and could not tell why. Try again in a few minutes.',
};

/** The start of every neutral message; the chat tool's phase text says the same (project-document-tools.ts:144). */
export const EXTRACTION_FAILED_MESSAGE = 'Parameters could not be extracted from this document';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;
/** RetryError → lastError → (a wrapped cause); deeper nesting is not produced by the AI SDK. */
const MAX_ERROR_HOPS = 3;

/**
 * The provider's HTTP status on an AI SDK error: APICallError carries `statusCode`, and RetryError
 * (a retryable status after maxRetries) wraps the last attempt in `lastError`. Read by shape, not by
 * class, because the Worker bundle minifies class names (audit: "[B] invalid x-api-key").
 */
function providerStatus(err: unknown): number | null {
  let current: unknown = err;
  for (let hop = 0; hop < MAX_ERROR_HOPS && current !== null && typeof current === 'object'; hop++) {
    const { statusCode, lastError } = current as { statusCode?: unknown; lastError?: unknown };
    if (typeof statusCode === 'number') return statusCode;
    current = lastError;
  }
  return null;
}

/** Maps a failed model call to a neutral failure code by the provider's HTTP status. */
export function extractionFailureCode(err: unknown): ExtractionFailureCode {
  const status = providerStatus(err);
  if (status === null) return 'unknown';
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) return 'provider_auth';
  if (status === HTTP_TOO_MANY_REQUESTS) return 'provider_rate_limit';
  if (status >= HTTP_SERVER_ERROR_MIN) return 'provider_unavailable'; // includes 529 overloaded
  return 'provider_rejected';
}

/** Logs the provider's text for operators (`wrangler tail`) and returns only the code. */
export function noteExtractionFailure(
  err: unknown,
  stage: 'classification' | 'domain' | 'extraction',
): ExtractionFailureCode {
  const code = extractionFailureCode(err);
  console.error(JSON.stringify({
    event: 'project_extraction_provider_error',
    stage,
    code,
    detail: err instanceof Error ? err.message : String(err),
  }));
  return code;
}

/** e.g. "Parameters could not be extracted from this document (provider_auth)." */
export function extractionFailedMessage(code: ExtractionFailureCode): string {
  return `${EXTRACTION_FAILED_MESSAGE} (${code}).`;
}

/** The sentence for a code. */
export function failureSentence(code: ExtractionFailureCode): string {
  return FAILURE_SENTENCES[code];
}

/** True for a string that is one of the codes above; prototype keys such as "toString" are not codes. */
export function isExtractionFailureCode(value: unknown): value is ExtractionFailureCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FAILURE_SENTENCES, value);
}

/** The code a failed upload's stored extractedParams carries, or null for a row written before EBATT-777. */
export function storedFailureCode(extractedParams: unknown): ExtractionFailureCode | null {
  if (extractedParams === null || typeof extractedParams !== 'object') return null;
  const { code } = extractedParams as { code?: unknown };
  return isExtractionFailureCode(code) ? code : null;
}

/** The engine's error for a failed model call: the neutral message plus its code. */
export function extractionFailed(
  code: ExtractionFailureCode,
): { phase: 'extraction'; code: ExtractionFailureCode; message: string } {
  return { phase: 'extraction', code, message: extractionFailedMessage(code) };
}

/**
 * EBATT-927 (W1-6): how long an `extracting` upload may go without a status
 * write before the status route calls it stalled and retry accepts it.
 *
 * The engine sends the file to Sonnet twice (classify, then extract) with a
 * general-schema fallback that can add a third call
 * (extraction-engine.ts:201-290). The design's targets are 25 s for 10 text
 * pages, 45 s for 10 scanned pages and 60-90 s for 60 pages
 * (assistant-redesign.md:159-161, targets not measurements). Ten minutes is
 * ~6.7x the 60-page target: a large PDF still in flight is never reported
 * stalled, and a waitUntil eviction is recoverable.
 */
export const EXTRACTION_STALL_MS = 10 * 60 * 1000;

/** The derived code the status route returns; never a stored status value. */
export const EXTRACTION_STALLED_CODE = 'extraction_stalled';

/**
 * True when an upload row is still `extracting` and has not been updated for
 * the stall limit. `updatedAtSeconds` is the row's epoch-seconds `updated_at`.
 */
export function isExtractionStalled(
  status: string,
  updatedAtSeconds: number,
  nowMs: number,
): boolean {
  return (
    status === 'extracting' &&
    nowMs - updatedAtSeconds * 1000 >= EXTRACTION_STALL_MS
  );
}
