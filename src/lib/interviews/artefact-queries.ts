/**
 * interview_artefacts reads and writes (EBATT-727 Sprint 2, SPEC §4.4): the guarded INSERT, the
 * uploader's own-row list, find, delete, mark pending and the operator lookup. Every write carries
 * its guard inside the SQL, so a status that changes between the route's check and the statement
 * still writes nothing. Counts are `RETURNING` rows, never `meta.changes` (as withdrawal.ts:128).
 * No log call, and no file name, description or key is ever passed to one (A7).
 *
 * EBATT-846: `deleted` is terminal (the object is gone), so a deleted row is neither listed, found,
 * counted against the upload cap, nor re-marked pending.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewArtefactStatus } from "./vocab";
import type { RespondentArtefactView } from "./artefact-bodies";
import type { ArtefactObjectRow } from "./artefact-storage";
import { INTERVIEW_ARTEFACT_MAX_FILES } from "./artefact-files";

/** A validated upload, ready for the INSERT; `uploadedBy` is always present on a new row. */
export interface NewArtefact {
  id: string; respondentId: string; responseId: string | null; questionId: string | null;
  r2Key: string; fileName: string; contentType: string; sizeBytes: number; sha256: string;
  description: string | null; uploadedBy: string;
}
/** What the operator download needs: the row's identity and the object's type and size. */
export interface StoredArtefact extends ArtefactObjectRow { contentType: string; sizeBytes: number }

/**
 * ?1 id, ?2 respondent id, ?3 response id or NULL, ?4 question id, ?5 r2 key, ?6 file name,
 * ?7 content type, ?8 size, ?9 sha256, ?10 description, ?11 uploader, ?12 the file cap. The guards
 * live in the write: an active respondent, fewer than ?12 rows, and a linked response that is this
 * respondent's and still in progress. A withdrawal or a completion between the route's checks and
 * this statement therefore writes nothing.
 */
const INSERT_SQL = `INSERT INTO interview_artefacts
  (id, respondent_id, response_id, question_id, r2_key, file_name, content_type, size_bytes,
   sha256, description, uploaded_by)
SELECT ?1, r.id, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
  FROM interview_respondents r
 WHERE r.id = ?2 AND r.status = 'active'
   AND (SELECT COUNT(*) FROM interview_artefacts a
         WHERE a.respondent_id = ?2 AND a.status <> 'deleted') < ?12
   AND (?3 IS NULL OR EXISTS (SELECT 1 FROM interview_responses s
         WHERE s.id = ?3 AND s.respondent_id = ?2 AND s.status = 'in_progress'))
RETURNING id`;

const VIEW_COLUMNS = `id, question_id AS questionId, file_name AS fileName,
  content_type AS contentType, size_bytes AS sizeBytes, description, status, created_at AS createdAt`;
const LIST_OWN_SQL = `SELECT ${VIEW_COLUMNS} FROM interview_artefacts
 WHERE respondent_id = ?1 AND status <> 'deleted' ORDER BY created_at, rowid`;
const FIND_OWN_SQL = `SELECT id, r2_key AS r2Key FROM interview_artefacts
 WHERE id = ?1 AND respondent_id = ?2 AND status <> 'deleted'`;
const DELETE_OWN_SQL = `DELETE FROM interview_artefacts WHERE id = ?1 AND respondent_id = ?2 RETURNING id`;
const MARK_PENDING_SQL = `UPDATE interview_artefacts SET status = 'delete_pending'
 WHERE id = ?1 AND respondent_id = ?2 AND status <> 'deleted' RETURNING id`;
/** The set response-detail.ts:62-66 lists: stored rows of an active respondent. */
const FIND_STORED_SQL = `SELECT a.id, a.r2_key AS r2Key, a.content_type AS contentType,
       a.size_bytes AS sizeBytes
  FROM interview_artefacts a JOIN interview_respondents r ON r.id = a.respondent_id
 WHERE a.id = ?1 AND a.status = 'stored' AND r.status = 'active'`;

/** One list row as the aliased SELECT returns it. */
interface ViewRow {
  id: string; questionId: string | null; fileName: string; contentType: string;
  sizeBytes: number; description: string | null; status: string; createdAt: string;
}

/** The eight fields a view names, built explicitly so a new column cannot leak (toInvitation idiom). */
function toView(row: ViewRow): RespondentArtefactView {
  return {
    id: row.id, questionId: row.questionId, fileName: row.fileName, contentType: row.contentType,
    sizeBytes: Number(row.sizeBytes), description: row.description,
    status: row.status as InterviewArtefactStatus, createdAt: row.createdAt,
  };
}

/** A new row id: `iart_` and a UUID (the ARTEFACT_ID shape). */
export function newArtefactId(): string {
  return `iart_${crypto.randomUUID()}`;
}

/** True only when D1 returned the new row. */
export async function insertArtefact(db: D1Database, row: NewArtefact): Promise<boolean> {
  const { results } = await db.prepare(INSERT_SQL).bind(
    row.id, row.respondentId, row.responseId, row.questionId, row.r2Key, row.fileName,
    row.contentType, row.sizeBytes, row.sha256, row.description, row.uploadedBy,
    INTERVIEW_ARTEFACT_MAX_FILES,
  ).all<{ id: string }>();
  return (results ?? []).length === 1;
}

/** The respondent's own rows, oldest first; only the eight view fields leave the database. */
export async function listOwnArtefacts(
  db: D1Database, respondentId: string,
): Promise<RespondentArtefactView[]> {
  const { results } = await db.prepare(LIST_OWN_SQL).bind(respondentId).all<ViewRow>();
  return (results ?? []).map(toView);
}

/** One own row's id and key, or null for another respondent's id and for an unknown one. */
export async function findOwnArtefact(
  db: D1Database, respondentId: string, artefactId: string,
): Promise<ArtefactObjectRow | null> {
  return db.prepare(FIND_OWN_SQL).bind(artefactId, respondentId)
    .first<{ id: string; r2Key: string }>();
}

/** True only when the DELETE returned the row; another respondent's id removes nothing. */
export async function deleteOwnArtefactRow(
  db: D1Database, respondentId: string, artefactId: string,
): Promise<boolean> {
  const { results } = await db.prepare(DELETE_OWN_SQL).bind(artefactId, respondentId)
    .all<{ id: string }>();
  return (results ?? []).length === 1;
}

/** True only when the UPDATE returned the row; status is the only column it touches. */
export async function markOwnArtefactPending(
  db: D1Database, respondentId: string, artefactId: string,
): Promise<boolean> {
  const { results } = await db.prepare(MARK_PENDING_SQL).bind(artefactId, respondentId)
    .all<{ id: string }>();
  return (results ?? []).length === 1;
}

/** A stored row of an active respondent, or null: a pending row and a withdrawn one are never served. */
export async function findStoredArtefact(
  db: D1Database, artefactId: string,
): Promise<StoredArtefact | null> {
  const row = await db.prepare(FIND_STORED_SQL).bind(artefactId).first<StoredArtefact>();
  return row ? { ...row, sizeBytes: Number(row.sizeBytes) } : null;
}
