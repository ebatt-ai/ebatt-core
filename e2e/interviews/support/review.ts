/**
 * J5 review-and-export support (EBATT-738, programme ic-e2e E5; PRD §4 J5, §5 E5). Seeds one invited
 * respondent of one cohort (consent allowing uploads, one in-progress A4@2 response, three answers),
 * uploads a deterministic 2 KB PDF through the real Worker route, and compares the downloaded bytes
 * and the CSV/JSON exports with what was seeded. P08 (J8, the full chain) reuses this module. Every id
 * carries the run id, so a second run is a bystander that proves the export filter; the R2 object is
 * removed by `deleteAsRespondent` only (`cleanupInterviewRun` deletes D1 rows, `fixtures.ts:135-139`).
 */
import { createHash } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../../src/lib/interviews/content/consent-texts";
import { EXPORT_COLUMNS, EXPORT_IDENTITY_COLUMNS } from "../../../src/lib/interviews/export";
import { INTERVIEW_ARTEFACTS_PATH } from "../../../src/lib/interviews/interview-api";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";
import type { InterviewRunIds } from "./fixtures";

/** The A4@2 questions the seeded response answers. */
export const SEEDED_QUESTION_IDS = ["A4.01", "A4.02", "A4.03"] as const;
/** The name the respondent's uploaded file is stored and listed under. */
export const UPLOAD_FILE_NAME = "j5-evidence.pdf";
const UPLOAD_SIZE_BYTES = 2048;
const PDF_HEADER = "%PDF-1.7\n";

/** The ids and answer texts `seedRespondentResponse` writes for one run. */
export interface SeededResponse {
  respondentId: string;
  consentId: string;
  responseId: string;
  /** `j5 <runId> answer <n>`, n = 1..3: no comma, quote or formula lead, so CSV cells stay plain. */
  answerTexts: string[];
}

/** What one export must hold: only `mine`'s rows, and none of the `forbidden` markers. */
export interface ExportExpectation {
  cohortId: string;
  mine: SeededResponse;
  forbidden: readonly string[];
  identityEmail: string | null; // the address every row carries with identity on; null = off
}

/** The JSON export's shipped envelope (`export/route.ts:66-72`), as far as this module reads it. */
interface ExportJsonBody {
  success: boolean;
  result: { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; includeIdentity: boolean };
}

/** Derives the ids and answer texts `seedRespondentResponse` writes; pure. */
export function seededResponseIds(ids: InterviewRunIds): SeededResponse {
  return {
    respondentId: `irp_e2e_${ids.runId}`,
    consentId: `ico_e2e_${ids.runId}`,
    responseId: `irs_e2e_${ids.runId}`,
    answerTexts: SEEDED_QUESTION_IDS.map((_questionId, index) => `j5 ${ids.runId} answer ${index + 1}`),
  };
}

/**
 * One active respondent (the run's respondent user and the invitation's address), a current consent
 * with `modes`, one in-progress A4@2 form response and three answers. Needs
 * `seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" })` first.
 */
export function seedRespondentResponse(ids: InterviewRunIds, modes: readonly string[]): SeededResponse {
  const seeded = seededResponseIds(ids);
  const answerRows = SEEDED_QUESTION_IDS.map((questionId, index) => `(${sqlLit(`ians_e2e_${ids.runId}_${index + 1}`)},
    ${sqlLit(seeded.responseId)}, ${sqlLit(questionId)}, 1, 'answered', ${sqlLit(seeded.answerTexts[index])}, 'form')`);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, status)
VALUES (${sqlLit(seeded.respondentId)}, ${sqlLit(ids.invitationId)}, ${sqlLit(ids.cohortId)}, 'invitation',
        ${sqlLit(ids.respondent.userId)}, ${sqlLit(ids.respondent.email)}, 'E2E Respondent', 'E2E Org',
        'E2E synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'active');
INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES (${sqlLit(seeded.consentId)}, ${sqlLit(seeded.respondentId)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit(JSON.stringify(modes))}, 'self', NULL);
INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, mode, status, started_at)
VALUES (${sqlLit(seeded.responseId)}, ${sqlLit(seeded.respondentId)}, 'A4', 'A4@2', 'form', 'in_progress',
        datetime('now'));
INSERT INTO interview_answers (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES ${answerRows.join(",\n  ")};`);
  return seeded;
}

/** Deterministic PDF bytes: the `%PDF-` magic, a comment naming the run, spaces to 2048 bytes. */
export function samplePdf(runId: string): Buffer {
  const bytes = Buffer.alloc(UPLOAD_SIZE_BYTES, 0x20);
  const header = Buffer.from(`${PDF_HEADER}% ebatt EBATT-738 e2e ${runId}\n`, "ascii");
  if (header.length > UPLOAD_SIZE_BYTES) {
    throw new Error(`samplePdf: header of ${header.length} bytes exceeds ${UPLOAD_SIZE_BYTES}`);
  }
  header.copy(bytes, 0);
  return bytes;
}

/** Lower-case hex sha256 of `bytes`: what the upload route stores (`artefact-storage.ts:36-39`). */
export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** POSTs `{ file, confirmShare: "true" }` as the respondent; throws unless 201; returns the artefact id. */
export async function uploadAsRespondent(
  request: APIRequestContext, bytes: Buffer, fileName: string,
): Promise<string> {
  const response = await request.post(INTERVIEW_ARTEFACTS_PATH, {
    multipart: { file: { name: fileName, mimeType: "application/pdf", buffer: bytes }, confirmShare: "true" },
  });
  if (response.status() !== 201) throw new Error(`upload: HTTP ${response.status()} ${await response.text()}`);
  return ((await response.json()) as { result: { id: string } }).result.id;
}

/** DELETEs `{ artefactId }` as the respondent; throws unless 200 with `result.deleted === true`. */
export async function deleteAsRespondent(request: APIRequestContext, artefactId: string): Promise<void> {
  const response = await request.delete(INTERVIEW_ARTEFACTS_PATH, { data: { artefactId } });
  const text = await response.text();
  const body = response.status() === 200 ? (JSON.parse(text) as { result?: { deleted?: boolean } }) : null;
  if (response.status() !== 200 || body?.result?.deleted !== true) throw new Error(`delete: HTTP ${response.status()} ${text}`);
}

/**
 * Runs `body`, then `cleanup` whatever happened. A failing body's error stays the reported one and a
 * cleanup error is recorded as a `cleanup-error` annotation; with a passing body a cleanup error fails
 * the test (#2277: a DELETE error in the finally used to replace the original failure).
 */
export async function withCleanup(body: () => Promise<void>, cleanup: () => Promise<void>): Promise<void> {
  let failure: { error: unknown } | null = null;
  try {
    await body();
  } catch (error) {
    failure = { error };
  }
  try {
    await cleanup();
  } catch (cleanupError) {
    if (failure === null) throw cleanupError;
    const description = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
    test.info().annotations.push({ type: "cleanup-error", description });
  }
  if (failure !== null) throw failure.error;
}

/** `interview_artefacts.sha256` for one id, or null when the row is absent. */
export function storedArtefactSha256(artefactId: string): string | null {
  const sha = runSqlite(`SELECT sha256 FROM interview_artefacts WHERE id = ${sqlLit(artefactId)}`)[0]?.sha256;
  return typeof sha === "string" ? sha : null;
}

/** RFC 4180 reader: quoted cells with doubled quotes, CRLF records; the final empty record is dropped. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') field += char;
      else if (text.charAt(i + 1) === '"') { field += '"'; i += 1; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") { record.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      if (char === "\r" && text.charAt(i + 1) === "\n") i += 1;
      records.push([...record, field]);
      record = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || record.length > 0) { record.push(field); records.push(record); }
  return records;
}

/** One column of a parsed export, by header name; throws when the header lacks it. */
function columnValues(records: string[][], name: string): string[] {
  const at = records[0].indexOf(name);
  if (at === -1) throw new Error(`export: no ${name} column`);
  return records.slice(1).map((cells) => cells[at] ?? "");
}

/** Fails the test (never returns null) when the rendered export link lost its href. */
function requireHref(href: string | null, label: string): string {
  expect(href, `${label} href`).not.toBeNull();
  if (href === null) throw new Error(`${label} link has no href`);
  return href;
}

/**
 * Fetches the cohort's CSV through the href the console rendered (operator cookies) and asserts its
 * contents: header, three records, this cohort's respondent only, the seeded answer texts, no
 * bystander marker. Identity-off only: the console renders no other CSV href.
 */
export async function expectCohortCsv(
  request: APIRequestContext, href: string | null, baseURL: string, want: ExportExpectation,
): Promise<void> {
  const url = requireHref(href, "Download CSV");
  expect(url).toContain(`cohortId=${want.cohortId}`);
  expect(url).toContain("includeIdentity=false");
  const response = await request.get(new URL(url, baseURL).toString());
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers["content-type"]).toContain("text/csv");
  expect(headers["content-disposition"]).toContain("interview-export.csv");
  const text = await response.text();
  const records = parseCsv(text);
  expect(records[0]).toEqual([...EXPORT_COLUMNS]);
  expect(records.length).toBe(want.mine.answerTexts.length + 1);
  for (const value of columnValues(records, "respondentId")) expect(value).toBe(want.mine.respondentId);
  for (const value of columnValues(records, "cohortId")) expect(value).toBe(want.cohortId);
  expect([...columnValues(records, "answerText")].sort()).toEqual([...want.mine.answerTexts].sort());
  for (const marker of want.forbidden) expect(text).not.toContain(marker);
}

/**
 * Fetches the cohort's JSON export through the console's own href and asserts the envelope, the column
 * set (identity exactly when asked), `rowCount`, the A12.1 in-progress status, the seeded answer texts,
 * the identity columns, and no marker from the bystander cohort.
 */
export async function expectCohortJson(
  request: APIRequestContext, href: string | null, baseURL: string, want: ExportExpectation,
): Promise<void> {
  const identity = want.identityEmail !== null;
  const url = requireHref(href, "Download JSON");
  expect(url).toContain(`cohortId=${want.cohortId}`);
  expect(url).toContain(`includeIdentity=${String(identity)}`);
  const response = await request.get(new URL(url, baseURL).toString());
  expect(response.status()).toBe(200);
  const text = await response.text();
  const body = JSON.parse(text) as ExportJsonBody;
  expect(body.success).toBe(true);
  const { columns, rows, rowCount, includeIdentity } = body.result;
  expect(columns).toEqual(identity ? [...EXPORT_COLUMNS, ...EXPORT_IDENTITY_COLUMNS] : [...EXPORT_COLUMNS]);
  expect(rowCount).toBe(want.mine.answerTexts.length);
  expect(rows.length).toBe(want.mine.answerTexts.length);
  expect(includeIdentity).toBe(identity);
  for (const row of rows) {
    expect(row.respondentId).toBe(want.mine.respondentId);
    expect(row.cohortId).toBe(want.cohortId);
    expect(row.responseStatus).toBe("in_progress");
    if (identity) expect(row.email).toBe(want.identityEmail);
    else for (const column of EXPORT_IDENTITY_COLUMNS) expect(Object.keys(row)).not.toContain(column);
  }
  expect(rows.map((row) => String(row.answerText)).sort()).toEqual([...want.mine.answerTexts].sort());
  for (const marker of want.forbidden) expect(text).not.toContain(marker);
}
