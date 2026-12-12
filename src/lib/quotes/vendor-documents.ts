/**
 * Vendor document filing primitive (EBATT-334 Sprint 1).
 *
 * Files an uploaded vendor file into the *buyer's* project doc-register as an
 * `originator='SUPPLIER'` document at ISO-19650 status `S1` (Issued for Review).
 * The target tenant / owner / project_code are resolved server-side from the
 * RFQ's linked project — NEVER supplied by the (cross-tenant) vendor.
 *
 * Mirrors the ordered-write sequence of the production `saveGeneratedDocument`
 * path (`src/lib/doc-register/save.ts`): generateDocNumber → INSERT doc_register
 * → DOC_CREATED event → R2 upload → INSERT doc_versions → VERSION_CREATED event.
 * D1 has no multi-statement transactions on Workers; the ordered-write tradeoff
 * (and its content-addressed-orphan tolerance on a post-R2 D1 failure) is the
 * same one save.ts documents (spec §7).
 *
 * Caller-free in Sprint 1: the Sprint-2 route
 * (`POST /api/v1/manufacturer/rfqs/[id]/documents`) is the first importer.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocTypeV2 } from '@/lib/doc-register/types';
import { DOC_TYPE_V2_LABELS } from '@/lib/doc-register/types';
import { uploadAndFinalize } from '@/lib/doc-register/storage';
import { generateDocNumber } from '@/lib/doc-register/doc-number';
import {
  computeEventHash,
  getLatestEventHash,
} from '@/lib/doc-register/event-ledger';

/** Curated subset of DOC_TYPES_V2 a vendor may file against an RFQ. */
export const VENDOR_UPLOAD_DOC_TYPES = [
  'VENDOR_CALC_IEEE485',
  'VENDOR_CALC_H2',
  'SDS',
  'CERT485',
  'CERT50272',
  'VENDOR_CLARIFICATION', // catch-all for spec sheets / datasheets / drawings
] as const satisfies readonly DocTypeV2[];

export type VendorUploadDocType = (typeof VENDOR_UPLOAD_DOC_TYPES)[number];

/** Distinguishes caller-facing failure modes from unexpected errors. */
export type VendorDocErrorCode = 'no_project' | 'project_not_found';

/** Thrown when the RFQ cannot be resolved to a fileable project. */
export class VendorDocError extends Error {
  constructor(
    public readonly code: VendorDocErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'VendorDocError';
  }
}

export interface FileVendorDocumentParams {
  db: D1Database;
  /** PROJECT_DOCS R2 binding. */
  r2: R2Bucket;
  quoteRequestId: string;
  manufacturerId: number;
  manufacturerName: string;
  docType: VendorUploadDocType;
  fileBytes: ArrayBuffer;
  filename: string;
  /** MIME type. */
  fileType: string;
}

export interface FileVendorDocumentResult {
  docRegisterId: string;
  docVersionId: string;
  docNumber: string;
  projectId: string;
}

interface RfqProjectRow {
  project_id: string;
  tenant_id: string;
  user_id: string;
}

/**
 * Resolve the RFQ's project (tenant/owner/project_code) and file the uploaded
 * file into that project's doc_register as an `originator='SUPPLIER'` document
 * at status `S1`. Throws `VendorDocError('no_project')` for an orphan quote and
 * `VendorDocError('project_not_found')` when the project is dangling or has no
 * document code.
 */
export async function fileVendorDocument(
  p: FileVendorDocumentParams,
): Promise<FileVendorDocumentResult> {
  // 1. Resolve the RFQ's project + tenant + owner (server-authoritative).
  const link = await p.db
    .prepare(
      `SELECT pc.id AS project_id, pc.tenant_id AS tenant_id, pc.user_id AS user_id
         FROM quote_requests qr
         JOIN project_contexts pc ON pc.id = qr.project_id
        WHERE qr.id = ?`,
    )
    .bind(p.quoteRequestId)
    .first<RfqProjectRow>();

  if (!link) {
    // Either the quote has no project_id (orphan) or the project is gone.
    const orphan = await p.db
      .prepare(`SELECT project_id FROM quote_requests WHERE id = ?`)
      .bind(p.quoteRequestId)
      .first<{ project_id: string | null }>();
    throw new VendorDocError(
      orphan && orphan.project_id === null ? 'no_project' : 'project_not_found',
      'This RFQ is not linked to a project, so vendor documents cannot be filed.',
    );
  }

  const {
    project_id: projectId,
    tenant_id: tenantId,
    user_id: ownerUserId,
  } = link;

  // 2. Doc number + content-addressed R2 upload.
  // generateDocNumber throws a plain Error when project_code is null/empty
  // (project_contexts.project_code DEFAULT ''); surface it as a clean caller
  // failure so the Sprint-2 route returns 422 rather than 500 (Discrepancy 3).
  let docNumber: string;
  try {
    const generated = await generateDocNumber({
      db: p.db,
      tenantId,
      projectId,
      docType: p.docType,
    });
    docNumber = generated.docNumber;
  } catch {
    throw new VendorDocError(
      'project_not_found',
      'The RFQ project has no document code, so vendor documents cannot be filed.',
    );
  }

  const docRegisterId = crypto.randomUUID();
  const { sha256, r2Key, fileSizeBytes } = await uploadAndFinalize(
    p.r2,
    docRegisterId,
    p.fileBytes,
    p.fileType || undefined,
  );
  const title = `${DOC_TYPE_V2_LABELS[p.docType]} — ${p.manufacturerName}`;

  // 3. doc_register (SUPPLIER, S1, owned by the buyer) + DOC_CREATED event.
  await p.db
    .prepare(
      `INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id)
       VALUES (?, ?, ?, ?, ?, ?, 'SUPPLIER', 1, 'S1', ?)`,
    )
    .bind(docRegisterId, tenantId, projectId, docNumber, title, p.docType, ownerUserId)
    .run();

  const prevHash = await getLatestEventHash(p.db, projectId);
  const createdPayload = JSON.stringify({
    docNumber,
    title,
    docType: p.docType,
    originator: 'SUPPLIER',
    manufacturerId: p.manufacturerId,
    quoteRequestId: p.quoteRequestId,
  });
  const createdHash = await computeEventHash(prevHash, createdPayload);
  await p.db
    .prepare(
      `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, 'DOC_CREATED', ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      tenantId,
      projectId,
      docRegisterId,
      createdPayload,
      ownerUserId,
      createdHash,
      prevHash,
    )
    .run();

  // 4. doc_versions rev 1 + VERSION_CREATED event (same shape as save.ts 5/6).
  const docVersionId = crypto.randomUUID();
  const filename = p.filename || `${docNumber}-revA`;
  await p.db
    .prepare(
      `INSERT INTO doc_versions (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, user_id, is_pro, sealed_externally, change_reason)
       VALUES (?, ?, ?, 1, 'S1', ?, ?, ?, ?, ?, ?, 0, 0, NULL)`,
    )
    .bind(
      docVersionId,
      tenantId,
      docRegisterId,
      sha256,
      r2Key,
      fileSizeBytes,
      filename,
      p.fileType || 'application/octet-stream',
      ownerUserId,
    )
    .run();

  const prevHashV = await getLatestEventHash(p.db, projectId);
  const payloadV = JSON.stringify({ docId: docRegisterId, rev: 1, sha256 });
  const hashV = await computeEventHash(prevHashV, payloadV);
  await p.db
    .prepare(
      `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, ?, 'VERSION_CREATED', ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      tenantId,
      projectId,
      docRegisterId,
      docVersionId,
      payloadV,
      ownerUserId,
      hashV,
      prevHashV,
    )
    .run();

  return { docRegisterId, docVersionId, docNumber, projectId };
}
