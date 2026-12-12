/**
 * EBATT-539 (PRD D3): files an Assistant upload into its project's document
 * register while the upload request is still open, so E1 lists it before
 * extraction finishes.
 *
 * One D1 batch (atomic): doc_register (rev 1, S0, originator USER), DOC_CREATED,
 * doc_versions (rev 1, the upload's own R2 object, upload_id set),
 * VERSION_CREATED, and the upload's project_id + superseded_by_doc_register_id
 * link (0076, 0051) — the link also makes the legacy backfill
 * (project-documents/migration.ts) skip the row. Zero R2 writes (D-4).
 * Identical bytes already filed in the project under the same doc type are not
 * filed twice: the upload is linked to that document instead (D-7).
 */
import type { D1Database, D1PreparedStatement } from '@/lib/cloudflare-types';
import type { DocTypeV2 } from './types';
import { generateDocNumber } from './doc-number';
import { computeEventHash, getLatestEventHash } from './event-ledger';
import { verifyProjectContextOwnership } from './ownership';
import { ProjectAccessDeniedError } from './save';

/** D3: an upload made in the Assistant from a project is filed under E1 as a specification. */
export const ASSISTANT_UPLOAD_DOC_TYPE: DocTypeV2 = 'SPECIFICATION';

export interface FileUploadParams {
  tenantId: string;
  userId: string;
  projectId: string;
  /** project_document_uploads.id — recorded on doc_versions.upload_id and linked back. */
  uploadId: string;
  docType: DocTypeV2;
  /** Shown in E1 and the Documents card: the original filename. */
  title: string;
  filename: string;
  /** doc_versions.file_type; the download route serves it as Content-Type. */
  mimeType: string;
  /** The upload's own PROJECT_DOCS key; nothing is copied (D-4). */
  r2Key: string;
  sha256: string;
  fileSizeBytes: number;
}

export interface FiledUpload {
  docRegisterId: string;
  docNumber: string;
  /** True when identical bytes were already filed and the upload was linked to that document (D-7). */
  reused: boolean;
}

/** Ids, payloads and hashes of a new filing, computed before the batch is built. */
interface FilingValues {
  docRegisterId: string;
  docVersionId: string;
  docNumber: string;
  createdPayload: string;
  createdHash: string;
  versionPayload: string;
  versionHash: string;
  prevHash: string | null;
}

function linkUpload(db: D1Database, p: FileUploadParams, docRegisterId: string): D1PreparedStatement {
  return db
    .prepare(
      'UPDATE project_document_uploads SET project_id = ?, superseded_by_doc_register_id = ? WHERE id = ? AND user_id = ?',
    )
    .bind(p.projectId, docRegisterId, p.uploadId, p.userId);
}

/**
 * The 4 INSERTs of a new filing, in FK order. Column lists mirror save.ts;
 * doc_versions.is_pro and sealed_externally take their defaults.
 */
function filingInserts(db: D1Database, p: FileUploadParams, v: FilingValues): D1PreparedStatement[] {
  return [
    db.prepare(
      `INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id)
       VALUES (?, ?, ?, ?, ?, ?, 'USER', 1, 'S0', ?)`,
    ).bind(v.docRegisterId, p.tenantId, p.projectId, v.docNumber, p.title, p.docType, p.userId),
    db.prepare(
      `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, 'DOC_CREATED', ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), p.tenantId, p.projectId, v.docRegisterId, v.createdPayload, p.userId, v.createdHash, v.prevHash),
    db.prepare(
      `INSERT INTO doc_versions (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, user_id, upload_id)
       VALUES (?, ?, ?, 1, 'S0', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(v.docVersionId, p.tenantId, v.docRegisterId, p.sha256, p.r2Key, p.fileSizeBytes, p.filename, p.mimeType, p.userId, p.uploadId),
    db.prepare(
      `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, ?, 'VERSION_CREATED', ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), p.tenantId, p.projectId, v.docRegisterId, v.docVersionId, v.versionPayload, p.userId, v.versionHash, v.createdHash),
  ];
}

/** Throws ProjectAccessDeniedError when userId does not own projectId (not found and not yours alike). */
export async function fileUploadToProject(db: D1Database, p: FileUploadParams): Promise<FiledUpload> {
  // Gate FIRST, before the duplicate SELECT can confirm another project's hash (EBATT-505 shape).
  if (!(await verifyProjectContextOwnership(db, p.tenantId, p.projectId, p.userId))) {
    throw new ProjectAccessDeniedError();
  }

  const existing = await db
    .prepare(
      `SELECT r.id, r.doc_number FROM doc_register r
         JOIN doc_versions v ON v.doc_id = r.id AND v.rev_number = r.current_rev
        WHERE r.tenant_id = ? AND r.project_id = ? AND r.doc_type = ? AND v.sha256 = ?
          AND r.current_status != 'S5'
        LIMIT 1`,
    )
    .bind(p.tenantId, p.projectId, p.docType, p.sha256)
    .first<{ id: string; doc_number: string }>();
  if (existing) {
    await linkUpload(db, p, existing.id).run();
    return { docRegisterId: existing.id, docNumber: existing.doc_number, reused: true };
  }

  const { docNumber } = await generateDocNumber({
    db, tenantId: p.tenantId, projectId: p.projectId, docType: p.docType,
  });
  const docRegisterId = crypto.randomUUID();
  const docVersionId = crypto.randomUUID();
  const createdPayload = JSON.stringify({ docNumber, title: p.title, docType: p.docType, originator: 'USER' });
  const prevHash = await getLatestEventHash(db, p.projectId);
  const createdHash = await computeEventHash(prevHash, createdPayload);
  const versionPayload = JSON.stringify({ docId: docRegisterId, rev: 1, sha256: p.sha256 });
  const versionHash = await computeEventHash(createdHash, versionPayload);

  const values: FilingValues = {
    docRegisterId, docVersionId, docNumber, createdPayload, createdHash, versionPayload, versionHash, prevHash,
  };
  await db.batch([...filingInserts(db, p, values), linkUpload(db, p, docRegisterId)]);
  return { docRegisterId, docNumber, reused: false };
}
