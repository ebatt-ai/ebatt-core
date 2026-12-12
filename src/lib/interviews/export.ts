/**
 * The interview export query (EBATT-726 Sprint 3; SPEC §4.4, decisions 5 and 7, amendments A1 and A3).
 * One row per answer for one cohort. Identity is selected only when asked for (Decision 5): with
 * `includeIdentity: false` the five identity columns are not in the SQL at all, so no reader can leak
 * what was never loaded. An invited respondent with NULL identity columns falls back to the
 * invitation's email, person and organisation through COALESCE; role title and country are
 * respondent-only. A3's row and character budgets are one aggregate over the same filter, run before
 * a single row is read, and a partial file is never returned. A12.1 (PROVISIONAL) includes
 * in-progress responses: `responseStatus` is how a reader tells them apart. A1 requires a cohort, so
 * one download never spans cohorts. Nothing here logs, calls a model or imports the hypothesis tags
 * (A2(d)); the model's summary stays in its own column away from the respondent's words (SPEC §2).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { csvDocument, type CsvCell } from "./export-csv";
import type {
  InterviewAnswerDisposition, InterviewAnswerSource, InterviewChannelRole, InterviewCompletionBasis,
  InterviewGuideId, InterviewRespondentSource, InterviewResponseKind, InterviewResponseStatus,
} from "./vocab";

export const INTERVIEW_EXPORT_STANDARD = "EBATT-726";
export const EXPORT_ROW_LIMIT = 2000;
/** A3: 4,000,000 characters (SQLite LENGTH, not bytes) of answer text, summaries and structured JSON across one export. */
export const EXPORT_CHAR_LIMIT = 4_000_000;
export const EXPORT_FILE_NAME = "interview-export.csv";
export const MODEL_SUMMARY_NOTE =
  "modelSummaryNotRespondentWords is a model's summary of the answer, never the respondent's own "
  + "words; answerText holds the respondent's words.";

/** One answer. answerText and modelSummaryNotRespondentWords are always separate fields. */
export interface InterviewExportRow {
  cohortId: string;
  respondentId: string;
  respondentSource: InterviewRespondentSource;
  channelRole: InterviewChannelRole | null;
  sectorsJson: string | null;
  responseId: string;
  responseKind: InterviewResponseKind;
  responseStatus: InterviewResponseStatus;
  completionBasis: InterviewCompletionBasis | null;
  guideId: InterviewGuideId;
  setVersion: string;
  questionId: string;
  questionRev: number;
  disposition: InterviewAnswerDisposition;
  answerText: string | null;
  answerSource: InterviewAnswerSource;
  structuredJson: string | null;
  modelSummaryNotRespondentWords: string | null;
  modelSummaryModel: string | null;
  answerUpdatedAt: string;
}

/** Present only with includeIdentity (Decision 5). */
export interface InterviewExportIdentity {
  email: string | null;
  personName: string | null;
  organisationName: string | null;
  roleTitle: string | null;
  country: string | null;
}

export type InterviewExportRecord = InterviewExportRow & Partial<InterviewExportIdentity>;

/** A1: the cohort is required, so one download never spans cohorts. */
export interface ExportFilter { cohortId: string; includeIdentity: boolean }

/** A3: a refusal carries both budgets, so the caller can explain which one was hit. */
export type ExportOutcome =
  | { kind: "rows"; columns: readonly string[]; rows: InterviewExportRecord[] }
  | { kind: "too_large"; limit: number; charLimit: number };

export const EXPORT_COLUMNS = [
  "cohortId", "respondentId", "respondentSource", "channelRole", "sectorsJson", "responseId",
  "responseKind", "responseStatus", "completionBasis", "guideId", "setVersion", "questionId",
  "questionRev", "disposition", "answerText", "answerSource", "structuredJson",
  "modelSummaryNotRespondentWords", "modelSummaryModel", "answerUpdatedAt",
] as const satisfies readonly (keyof InterviewExportRow)[];
export const EXPORT_IDENTITY_COLUMNS = [
  "email", "personName", "organisationName", "roleTitle", "country",
] as const satisfies readonly (keyof InterviewExportIdentity)[];

const BASE_SELECT = `SELECT p.cohort_id AS cohortId, p.id AS respondentId, p.source AS respondentSource,
       p.channel_role AS channelRole, p.sectors_json AS sectorsJson, r.id AS responseId,
       r.kind AS responseKind, r.status AS responseStatus, r.completion_basis AS completionBasis,
       r.guide_id AS guideId, r.bank_version AS setVersion, a.question_id AS questionId,
       a.question_rev AS questionRev, a.disposition, a.answer_text AS answerText,
       a.source AS answerSource, a.structured_json AS structuredJson,
       a.ai_summary AS modelSummaryNotRespondentWords, a.ai_summary_model AS modelSummaryModel,
       a.updated_at AS answerUpdatedAt`;
/** Decision 5: appended only with includeIdentity; a constant, never built from input. */
const IDENTITY_SELECT = `,
       COALESCE(p.email, i.email) AS email, COALESCE(p.person_name, i.person_name) AS personName,
       COALESCE(p.organisation_name, i.organisation_name) AS organisationName,
       p.role_title AS roleTitle, p.country`;
/** A1: the cohort is required. A12.1: no r.status filter, so in-progress answers are included too. */
const FROM_WHERE = `
  FROM interview_answers a
  JOIN interview_responses r ON r.id = a.response_id
  JOIN interview_respondents p ON p.id = r.respondent_id
  LEFT JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE p.status = 'active' AND p.cohort_id = ?1`;
/** A3: one aggregate over the same filter, run before a single row is loaded. */
const EXPORT_BUDGET_SQL = `SELECT COUNT(*) AS rowCount,
       COALESCE(SUM(COALESCE(LENGTH(a.answer_text), 0) + COALESCE(LENGTH(a.ai_summary), 0)
         + COALESCE(LENGTH(a.structured_json), 0)), 0) AS charCount${FROM_WHERE}`;
const ROWS_ORDER = ` ORDER BY r.started_at, r.rowid, a.question_id LIMIT ?2`;

/** A3's aggregate row; both values are INTEGER/REAL and are normalised with Number(). */
interface ExportBudgetRow { rowCount: number; charCount: number }

/** Active respondents only; ordered by response start, response, question id. */
export async function loadInterviewExport(db: D1Database, filter: ExportFilter): Promise<ExportOutcome> {
  const budget = await db.prepare(EXPORT_BUDGET_SQL).bind(filter.cohortId).first<ExportBudgetRow>();
  const tooLarge = { kind: "too_large", limit: EXPORT_ROW_LIMIT, charLimit: EXPORT_CHAR_LIMIT } as const;
  if (Number(budget?.rowCount ?? 0) > EXPORT_ROW_LIMIT) return tooLarge;
  if (Number(budget?.charCount ?? 0) > EXPORT_CHAR_LIMIT) return tooLarge;
  const sql = `${BASE_SELECT}${filter.includeIdentity ? IDENTITY_SELECT : ""}${FROM_WHERE}${ROWS_ORDER}`;
  const { results } = await db
    .prepare(sql).bind(filter.cohortId, EXPORT_ROW_LIMIT + 1).all<InterviewExportRecord>();
  const rows = results ?? [];
  // Defensive: a row added between the aggregate and this read must not truncate silently.
  if (rows.length > EXPORT_ROW_LIMIT) return tooLarge;
  const columns = filter.includeIdentity
    ? [...EXPORT_COLUMNS, ...EXPORT_IDENTITY_COLUMNS] : [...EXPORT_COLUMNS];
  return { kind: "rows", columns, rows: rows.map((row) => ({ ...row, questionRev: Number(row.questionRev) })) };
}

/** The CSV body for the columns and rows loadInterviewExport returned. */
export function interviewExportCsv(columns: readonly string[], rows: readonly InterviewExportRecord[]): string {
  // The record interfaces carry no index signature, so the column lookup reads through the cell union.
  const cells = rows.map(
    (row) => columns.map((column) => (row as unknown as Record<string, CsvCell>)[column]),
  );
  return csvDocument(columns, cells);
}
