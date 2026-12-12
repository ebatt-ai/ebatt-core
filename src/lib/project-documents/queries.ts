/**
 * D1 CRUD functions for project_document_uploads table (EBATT-052).
 * Raw SQL with parameter binding — no ORM.
 * All queries enforce user isolation via userId parameter.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  ProjectDocument,
  ProjectDocumentRow,
  UploadStatus,
  ProjectType,
} from './types';

// --- Row mapping ---

function mapRow(row: ProjectDocumentRow): ProjectDocument {
  let extractedParams: Record<string, unknown> | null = null;
  if (row.extracted_params) {
    try {
      extractedParams = JSON.parse(row.extracted_params);
    } catch {
      extractedParams = null;
    }
  }

  return {
    id: row.id,
    userId: row.user_id,
    workflowId: row.workflow_id,
    filename: row.filename,
    fileType: row.file_type as ProjectDocument['fileType'],
    r2Key: row.r2_key,
    fileSizeBytes: row.file_size_bytes,
    status: row.status as UploadStatus,
    projectType: row.project_type as ProjectType | null,
    extractedParams,
    extractionConfidence: row.extraction_confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // EBATT-539 (0076): null when unfiled, and when the column is not yet applied.
    projectId: row.project_id ?? null,
  };
}

// --- Create ---

export interface CreateUploadParams {
  userId: string;
  workflowId?: string | null;
  filename: string;
  fileType: string;
  r2Key: string;
  fileSizeBytes: number;
}

/** Insert a new upload record with status='pending'. Returns the generated ID. */
export async function createUploadRecord(
  db: D1Database,
  params: CreateUploadParams,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO project_document_uploads
     (id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
  ).bind(
    id,
    params.userId,
    params.workflowId ?? null,
    params.filename,
    params.fileType,
    params.r2Key,
    params.fileSizeBytes,
  ).run();

  return id;
}

// --- Read ---

/** Get a single upload by ID, scoped to user. Returns null if not found or wrong user. */
export async function getUploadById(
  db: D1Database,
  uploadId: string,
  userId: string,
): Promise<ProjectDocument | null> {
  const row = await db.prepare(
    'SELECT * FROM project_document_uploads WHERE id = ? AND user_id = ?',
  ).bind(uploadId, userId).first<ProjectDocumentRow>();

  return row ? mapRow(row) : null;
}

/** Get a single upload by ID without user scoping (for internal/AI tool use). */
export async function getUploadByIdInternal(
  db: D1Database,
  uploadId: string,
): Promise<ProjectDocument | null> {
  const row = await db.prepare(
    'SELECT * FROM project_document_uploads WHERE id = ?',
  ).bind(uploadId).first<ProjectDocumentRow>();

  return row ? mapRow(row) : null;
}

/** List uploads for a user, ordered by most recent. */
export async function listUserUploads(
  db: D1Database,
  userId: string,
  options?: { limit?: number; offset?: number },
): Promise<{ uploads: ProjectDocument[]; total: number }> {
  const limit = options?.limit ?? 20;
  const offset = options?.offset ?? 0;

  const countResult = await db.prepare(
    'SELECT COUNT(*) as count FROM project_document_uploads WHERE user_id = ?',
  ).bind(userId).first<{ count: number }>();
  const total = countResult?.count ?? 0;

  const result = await db.prepare(
    `SELECT * FROM project_document_uploads
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`,
  ).bind(userId, limit, offset).all<ProjectDocumentRow>();

  const uploads = (result.results ?? []).map(mapRow);
  return { uploads, total };
}

// --- Update ---

export interface UpdateStatusParams {
  status: UploadStatus;
  projectType?: ProjectType | null;
  extractedParams?: string | null;
  extractionConfidence?: number | null;
}

/** Update upload status and optionally set extraction results. */
export async function updateUploadStatus(
  db: D1Database,
  uploadId: string,
  params: UpdateStatusParams,
): Promise<void> {
  if (params.extractedParams !== undefined) {
    await db.prepare(
      `UPDATE project_document_uploads
       SET status = ?, project_type = ?, extracted_params = ?,
           extraction_confidence = ?, updated_at = unixepoch()
       WHERE id = ?`,
    ).bind(
      params.status,
      params.projectType ?? null,
      params.extractedParams ?? null,
      params.extractionConfidence ?? null,
      uploadId,
    ).run();
  } else {
    await db.prepare(
      `UPDATE project_document_uploads
       SET status = ?, updated_at = unixepoch()
       WHERE id = ?`,
    ).bind(params.status, uploadId).run();
  }
}

/** Confirm an extraction — sets status to 'confirmed'. User-scoped. */
export async function confirmExtraction(
  db: D1Database,
  uploadId: string,
  userId: string,
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE project_document_uploads
     SET status = 'confirmed', updated_at = unixepoch()
     WHERE id = ? AND user_id = ? AND status = 'review'`,
  ).bind(uploadId, userId).run();

  return (result.meta?.changes ?? 0) > 0;
}

/** Reject an extraction — sets status to 'rejected'. User-scoped. */
export async function rejectExtraction(
  db: D1Database,
  uploadId: string,
  userId: string,
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE project_document_uploads
     SET status = 'rejected', updated_at = unixepoch()
     WHERE id = ? AND user_id = ? AND status = 'review'`,
  ).bind(uploadId, userId).run();

  return (result.meta?.changes ?? 0) > 0;
}

/**
 * EBATT-539: Confirm & Save to Project ends the review of the uploads it cites.
 * Only uploads the caller owns, filed to projectId (0076), and still in 'review'.
 * Returns the number of rows moved to 'confirmed'.
 */
export async function confirmFiledUploads(
  db: D1Database,
  uploadIds: string[],
  projectId: string,
  userId: string,
): Promise<number> {
  if (uploadIds.length === 0) return 0;
  const placeholders = uploadIds.map(() => '?').join(', ');
  const result = await db.prepare(
    `UPDATE project_document_uploads
        SET status = 'confirmed', updated_at = unixepoch()
      WHERE id IN (${placeholders}) AND user_id = ? AND project_id = ? AND status = 'review'`,
  ).bind(...uploadIds, userId, projectId).run();
  return result.meta?.changes ?? 0;
}

/** Count uploads for a user within the last hour (for rate limiting). */
export async function countRecentUploads(
  db: D1Database,
  userId: string,
): Promise<number> {
  const oneHourAgo = Math.floor(Date.now() / 1000) - 3600;
  const result = await db.prepare(
    `SELECT COUNT(*) as count FROM project_document_uploads
     WHERE user_id = ? AND created_at > ?`,
  ).bind(userId, oneHourAgo).first<{ count: number }>();

  return result?.count ?? 0;
}
