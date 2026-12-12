/**
 * One response's transcript as an evidence export (EBATT-868 Sprint 2, SPEC §4, A2, A7).
 *
 * Seven stored columns, sorted by `seq`: the two migration-0113 flow columns (`questionId`, `kind`)
 * travel with the message so a reader can see which question a row belongs to and how it came to
 * exist. The CSV body is `csvDocument`'s (RFC 4180 quoting and formula neutralisation, export-csv.ts);
 * this module never re-implements the writer, reads a database or logs. The cohort export
 * (export.ts) stays one row per answer and is not touched (A7).
 */
import { csvDocument, type CsvCell } from "./export-csv";
import type { InterviewMessageFlow } from "./ai/transcript-store";

export const TRANSCRIPT_EXPORT_STANDARD = "EBATT-868";
export const TRANSCRIPT_EXPORT_FILE_NAME = "interview-transcript.csv";
export const TRANSCRIPT_EXPORT_COLUMNS = [
  "seq", "role", "questionId", "kind", "content", "modelId", "createdAt",
] as const;

export type TranscriptExportRow = Pick<
  InterviewMessageFlow, "seq" | "role" | "questionId" | "kind" | "content" | "modelId" | "createdAt"
>;

/** A copy sorted ascending by `seq`, projected to exactly the seven export columns. */
export function transcriptExportRows(
  messages: readonly InterviewMessageFlow[],
): TranscriptExportRow[] {
  return [...messages]
    .sort((left, right) => left.seq - right.seq)
    .map(({ seq, role, questionId, kind, content, modelId, createdAt }) =>
      ({ seq, role, questionId, kind, content, modelId, createdAt }));
}

/** The CSV attachment body: the seven-column header and one line per message. */
export function transcriptExportCsv(messages: readonly InterviewMessageFlow[]): string {
  const rows = transcriptExportRows(messages).map((row) =>
    TRANSCRIPT_EXPORT_COLUMNS.map((column) => row[column] as CsvCell));
  return csvDocument(TRANSCRIPT_EXPORT_COLUMNS, rows);
}
