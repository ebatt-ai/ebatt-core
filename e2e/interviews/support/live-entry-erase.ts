/**
 * Typed JSON readers and local-D1 helpers for the EBATT-739 J6 spec
 * (`e2e/interviews/live-entry-erase.runtime.spec.ts`), split out under plan FB2 so the spec stays
 * under the 300-line quality gate. Amendment 1 of the SPEC allows a new support file named for the
 * journey; the shared harness files are untouched.
 *
 * Playwright's `response.json()` is `any`, so every read goes through `readJson<T>` with a small
 * local interface holding only the fields the spec asserts. No production interface is imported:
 * `review-queries.ts` and `export.ts` are server modules whose import chain uses the `@/` alias.
 */
import { expect, type APIResponse, type Page } from "@playwright/test";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";

export const RESPONSES_PATH = "/api/v1/admin/interviews/responses";
export const EXPORT_PATH = "/api/v1/admin/interviews/export";

/** GET /responses summary fields this spec asserts (review-queries.ts:23-42). */
export interface Summary {
  id: string;
  respondentId: string;
  cohortId: string;
  guideId: string;
  bankVersion: string;
  mode: string;
  status: string;
  respondentSource: string;
  organisationName: string | null;
  answerCount: number;
}

/** One export row: only the columns this spec reads (export.ts:33-51, :72-77). */
export interface ExportRow {
  cohortId: string;
  respondentId: string;
  responseId: string;
  respondentSource: string;
  setVersion: string;
  questionId: string;
  disposition: string;
  answerText: string | null;
  answerSource: string;
}

export interface ListBody { result: { responses: Summary[] } }
export interface ExportBody { result: { rowCount: number; rows: ExportRow[] } }
export interface ErrorBody { error: { type: string; message: string } }

export interface WithdrawalCounts {
  answers: number;
  messages: number;
  reviews: number;
  verdicts: number;
  artefactRows: number;
  responses: number;
  consents: number;
}

export interface Withdrawal {
  withdrawnAt: string | null;
  deleted: WithdrawalCounts;
  artefactsPendingDeletion: number;
  invitationWithdrawn: boolean;
}

export interface WithdrawBody {
  result: {
    respondentId: string;
    withdrawal: Withdrawal | null;
    contactErased: boolean;
    pendingArtefacts: unknown;
  };
}

/** The response and respondent ids [739-a] recorded for the later tests. */
export interface Entered { respondentId: string; responseId: string }

/** One typed read of a response body; the caller names the shape. */
export async function readJson<T>(response: APIResponse): Promise<T> {
  return (await response.json()) as T;
}

/** The response, answer and consent rows still held for the entry (local D1). */
export function heldRows({ respondentId, responseId }: Entered): {
  responses: number; answers: number; consents: number;
} {
  const [row] = runSqlite(`SELECT
  (SELECT COUNT(*) FROM interview_responses WHERE respondent_id = ${sqlLit(respondentId)}) AS responses,
  (SELECT COUNT(*) FROM interview_answers WHERE response_id = ${sqlLit(responseId)}) AS answers,
  (SELECT COUNT(*) FROM interview_consents WHERE respondent_id = ${sqlLit(respondentId)}) AS consents`);
  return {
    responses: Number(row?.responses),
    answers: Number(row?.answers),
    consents: Number(row?.consents),
  };
}

/** GET /responses for this cohort query; expects 200 and returns the summaries ([739-a], [739-d]). */
export async function listResponses(page: Page, cohortQuery: string): Promise<Summary[]> {
  const response = await page.request.get(`${RESPONSES_PATH}?${cohortQuery}`);
  expect(response.status()).toBe(200);
  return (await readJson<ListBody>(response)).result.responses;
}

/** GET /export?format=json for this cohort query; expects 200 and returns its rowCount and rows. */
export async function exportJson(
  page: Page, cohortQuery: string,
): Promise<{ rowCount: number; rows: ExportRow[] }> {
  const response = await page.request.get(`${EXPORT_PATH}?${cohortQuery}&format=json`);
  expect(response.status()).toBe(200);
  const body = await readJson<ExportBody>(response);
  return { rowCount: body.result.rowCount, rows: body.result.rows };
}

/** GET /export?format=csv for this cohort query; expects 200 and returns its Content-Type and non-empty CRLF lines. */
export async function exportCsv(
  page: Page, cohortQuery: string,
): Promise<{ contentType: string; lines: string[] }> {
  const response = await page.request.get(`${EXPORT_PATH}?${cohortQuery}&format=csv`);
  expect(response.status()).toBe(200);
  const contentType = response.headers()["content-type"] ?? "";
  const body = await response.text();
  return { contentType, lines: body.split("\r\n").filter((line) => line !== "") };
}
