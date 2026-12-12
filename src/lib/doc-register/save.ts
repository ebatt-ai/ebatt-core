/**
 * Unified save primitive for generated PDFs (EBATT-214 Sprint 3).
 *
 * Single server-side entry point for persisting a generated PDF into a
 * project's doc-register. All future AI tools + calculator "Save to project"
 * paths funnel through this function (Sprint 5 wires IEEE 485; Sprint 6 wires
 * H2 venting + AI tools).
 *
 * Flow (per spec §5 Sprint 3 file 3):
 *   0. Ownership gate (EBATT-505) — p.userId must own p.projectId
 *   1. Compute server-canonical SHA-256 from pdfBytes
 *   2. Idempotency SELECT (30s window) — return existing row on match
 *   3a. Pro-upgrade branch: validate parent, reuse docRegisterId + docNumber,
 *       increment rev_number
 *   3c. Calculator re-save (#1263, reviseExisting): revise the project's
 *       current non-S5 caller-owned doc of docType; no DOC_CREATED
 *   3b. New document branch: generateDocNumber → INSERT doc_register → DOC_CREATED
 *   4. Upload PDF to R2 (content-addressed key objects/<sha256>)
 *   5. INSERT doc_versions
 *   6. Append VERSION_CREATED event
 *   7. UPDATE doc_register HEAD (current_rev, current_status)
 *
 * D1 has no multi-statement transactions on Workers. Ordered writes plus the
 * 30s idempotency window absorb the common retry case. Spec §11 item 5 /
 * parent-plan R6 accepts the low-volume TOCTOU risk. On a post-upload D1
 * failure the orchestrator logs the orphaned R2 object and rethrows; it never
 * deletes it (EBATT-641): the key is content-addressed and may back other rows.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocType, DocStatus } from './types';
import { computeSha256, uploadAndFinalize } from './storage';
import { generateDocNumber, intToRevisionLetter } from './doc-number';
import { computeEventHash, getLatestEventHash } from './event-ledger';
import { verifyProjectContextOwnership } from './ownership';

/** Idempotency window in seconds (per spec §5 Sprint 3). */
const IDEMPOTENCY_WINDOW_SECONDS = 30;

/**
 * Calculator deliverable types (#1263). The save route (POST /api/v1/doc-register/save)
 * sets `reviseExisting` for these, so a re-save into a project files the next revision of
 * that project's current document of the type instead of a new doc number. Server-side
 * callers (AI tool, drawings, packages) never set it; their behaviour is unchanged.
 */
export const REVISE_IN_PLACE_DOC_TYPES: ReadonlySet<DocType> = new Set<DocType>([
  'IEEE485',
  'H2VENT',
  'DCSC_REPORT',
  'SLD',
]);

/** Thrown when pro-upgrade parent validation fails (cross-tenant / user / project / docType). */
export class SaveValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaveValidationError';
  }
}

/**
 * Thrown when the caller does not own p.projectId, AND when p.projectId does
 * not exist. The two are deliberately indistinguishable (EBATT-505 AC#2): the
 * SELECT returns no row in both cases and this error carries no discriminator.
 */
export class ProjectAccessDeniedError extends SaveValidationError {
  constructor() {
    super('Project not found');
    this.name = 'ProjectAccessDeniedError';
  }
}

export interface SaveGeneratedDocumentParams {
  db: D1Database;
  r2: R2Bucket;
  tenantId: string;
  userId: string;
  projectId: string;
  docType: DocType;
  pdfBytes: ArrayBuffer;
  /** Already verified against pdfBytes at the route layer. */
  clientSha?: string;
  status: DocStatus;
  isProUpgrade?: boolean;
  parentDocRegisterId?: string;
  title?: string;
  /** Persists to doc_versions.is_pro (EBATT-218). Default 0. */
  isPro?: boolean;
  /** Persists to doc_versions.sealed_externally (EBATT-218). Default 0. */
  sealedExternally?: boolean;
  /** Persists to doc_versions.change_reason (EBATT-218). Default NULL. */
  changeReason?: string;
  /**
   * #1263: when no explicit pro-upgrade parent is given, revise the project's current
   * (non-S5) document of `docType` owned by `userId`, if one exists. Looked up
   * server-side after the step-0 ownership gate. Default false: a new document.
   */
  reviseExisting?: boolean;
}

export interface SaveResult {
  docRegisterId: string;
  docVersionId: string;
  revisionLetter: string;
  docNumber: string;
  sha256: string;
  /** ISO-8601 timestamp of this save operation (not of the parent doc). */
  createdAt: string;
}

interface IdempotencyHit {
  doc_register_id: string;
  doc_version_id: string;
  rev_number: number;
  sha256: string;
  current_rev: number;
  doc_number: string;
}

interface ParentRow {
  id: string;
  tenant_id: string;
  user_id: string;
  project_id: string;
  doc_type: string;
  doc_number: string;
  current_rev: number;
}

/** The project's current document of one type (branch 3c). */
interface CurrentDocRow {
  id: string;
  doc_number: string;
  current_rev: number;
}

/**
 * #1263: the project's current document of p.docType. That is the most recently updated
 * row that is not withdrawn (S5) and that the caller created. Every predicate comes from
 * the authoritative save params, never from a client-supplied id.
 */
async function findCurrentDocOfType(
  p: SaveGeneratedDocumentParams,
): Promise<CurrentDocRow | null> {
  return p.db
    .prepare(
      `SELECT id, doc_number, current_rev
         FROM doc_register
        WHERE tenant_id = ? AND project_id = ? AND doc_type = ? AND user_id = ?
          AND current_status != 'S5'
        ORDER BY updated_at DESC, doc_number DESC
        LIMIT 1`,
    )
    .bind(p.tenantId, p.projectId, p.docType, p.userId)
    .first<CurrentDocRow>();
}

export async function saveGeneratedDocument(
  p: SaveGeneratedDocumentParams,
): Promise<SaveResult> {
  // 0. Ownership gate. FIRST — before the SHA, before the idempotency SELECT.
  //    The idempotency SELECT is scoped by (tenant_id, project_id, doc_type,
  //    sha256) and returns a real docRegisterId + docNumber on a hit. Running
  //    the gate after it would let a non-owner confirm that a document with a
  //    known hash exists in someone else's project and read its doc number.
  //    Every caller is gated; there is no system authority (#1373 removed it).
  const owns = await verifyProjectContextOwnership(
    p.db,
    p.tenantId,
    p.projectId,
    p.userId,
  );
  if (!owns) throw new ProjectAccessDeniedError();

  // 1. Compute server-canonical SHA
  const sha256 = await computeSha256(p.pdfBytes);

  // 2. Idempotency SELECT
  const idem = await p.db
    .prepare(
      `SELECT r.id AS doc_register_id, v.id AS doc_version_id,
              v.rev_number AS rev_number, v.sha256 AS sha256,
              r.current_rev AS current_rev, r.doc_number AS doc_number
         FROM doc_register r
         JOIN doc_versions v ON v.doc_id = r.id AND v.rev_number = r.current_rev
        WHERE r.tenant_id = ? AND r.project_id = ? AND r.doc_type = ? AND v.sha256 = ?
          AND v.created_at > (unixepoch() - ${IDEMPOTENCY_WINDOW_SECONDS})
        LIMIT 1`,
    )
    .bind(p.tenantId, p.projectId, p.docType, sha256)
    .first<IdempotencyHit>();

  if (idem) {
    return {
      docRegisterId: idem.doc_register_id,
      docVersionId: idem.doc_version_id,
      revisionLetter: intToRevisionLetter(idem.rev_number),
      docNumber: idem.doc_number,
      sha256: idem.sha256,
      createdAt: new Date().toISOString(),
    };
  }

  // 3. Determine (docRegisterId, docNumber, nextRev) for the write path
  let docRegisterId: string;
  let docNumber: string;
  let nextRev: number;

  const explicitParent = Boolean(p.isProUpgrade && p.parentDocRegisterId);
  const current =
    !explicitParent && p.reviseExisting ? await findCurrentDocOfType(p) : null;

  if (explicitParent) {
    // 3a. Pro-upgrade branch
    const parent = await p.db
      .prepare(
        `SELECT id, tenant_id, user_id, project_id, doc_type, doc_number, current_rev
           FROM doc_register
          WHERE id = ?`,
      )
      .bind(p.parentDocRegisterId)
      .first<ParentRow>();

    if (!parent) {
      throw new SaveValidationError(
        `Pro-upgrade parent document not found: ${p.parentDocRegisterId}`,
      );
    }
    if (parent.tenant_id !== p.tenantId) {
      throw new SaveValidationError(
        'Pro-upgrade parent tenant mismatch (NFR-sec-3)',
      );
    }
    if (parent.user_id !== p.userId) {
      throw new SaveValidationError('Pro-upgrade parent user mismatch');
    }
    if (parent.project_id !== p.projectId) {
      throw new SaveValidationError('Pro-upgrade parent project mismatch');
    }
    if (parent.doc_type !== p.docType) {
      throw new SaveValidationError('Pro-upgrade parent docType mismatch');
    }

    docRegisterId = parent.id;
    docNumber = parent.doc_number;
    nextRev = parent.current_rev + 1;
  } else if (current) {
    // 3c. Calculator re-save (#1263): the next revision of the current document.
    //     The document exists, so no DOC_CREATED event; step 6 writes VERSION_CREATED.
    docRegisterId = current.id;
    docNumber = current.doc_number;
    nextRev = current.current_rev + 1;
  } else {
    // 3b. New document branch
    const generated = await generateDocNumber({
      db: p.db,
      tenantId: p.tenantId,
      projectId: p.projectId,
      docType: p.docType,
    });
    docNumber = generated.docNumber;
    docRegisterId = crypto.randomUUID();
    nextRev = 1;

    // INSERT doc_register row (current_rev=1 at creation; step 7 reaffirms)
    await p.db
      .prepare(
        `INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id)
         VALUES (?, ?, ?, ?, ?, ?, 'USER', 1, ?, ?)`,
      )
      .bind(
        docRegisterId,
        p.tenantId,
        p.projectId,
        docNumber,
        p.title ?? `${p.docType} document`,
        p.docType,
        p.status,
        p.userId,
      )
      .run();

    // Append DOC_CREATED event
    const prevHash = await getLatestEventHash(p.db, p.projectId);
    const payload = JSON.stringify({
      docNumber,
      title: p.title ?? null,
      docType: p.docType,
      originator: 'USER',
    });
    const eventHash = await computeEventHash(prevHash, payload);
    await p.db
      .prepare(
        `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, 'DOC_CREATED', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        p.tenantId,
        p.projectId,
        docRegisterId,
        payload,
        p.userId,
        eventHash,
        prevHash,
      )
      .run();
  }

  // 4. Upload PDF to content-addressed R2 storage
  const { r2Key, fileSizeBytes } = await uploadAndFinalize(
    p.r2,
    docRegisterId,
    p.pdfBytes,
    'application/pdf',
  );

  const docVersionId = crypto.randomUUID();
  const revisionLetter = intToRevisionLetter(nextRev);
  const filename = `${docNumber}-rev${revisionLetter}.pdf`;

  try {
    // 5. INSERT doc_versions
    await p.db
      .prepare(
        `INSERT INTO doc_versions (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, user_id, is_pro, sealed_externally, change_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'application/pdf', ?, ?, ?, ?)`,
      )
      .bind(
        docVersionId,
        p.tenantId,
        docRegisterId,
        nextRev,
        p.status,
        sha256,
        r2Key,
        fileSizeBytes,
        filename,
        p.userId,
        p.isPro ? 1 : 0,
        p.sealedExternally ? 1 : 0,
        p.changeReason ?? null,
      )
      .run();

    // 6. Append VERSION_CREATED event
    const prevHashV = await getLatestEventHash(p.db, p.projectId);
    const payloadV = JSON.stringify({
      docId: docRegisterId,
      rev: nextRev,
      sha256,
    });
    const eventHashV = await computeEventHash(prevHashV, payloadV);
    await p.db
      .prepare(
        `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, ?, 'VERSION_CREATED', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        p.tenantId,
        p.projectId,
        docRegisterId,
        docVersionId,
        payloadV,
        p.userId,
        eventHashV,
        prevHashV,
      )
      .run();

    // 7. UPDATE doc_register HEAD
    await p.db
      .prepare(
        `UPDATE doc_register
            SET current_rev = ?, current_status = ?, updated_at = unixepoch()
          WHERE id = ? AND tenant_id = ?`,
      )
      .bind(nextRev, p.status, docRegisterId, p.tenantId)
      .run();
  } catch (err) {
    // EBATT-641: never delete here. r2Key is content-addressed (objects/<sha256>)
    // and uploadAndFinalize skips the PUT when the key already exists, so these
    // bytes may back another row, in this tenant or another. An orphan is harmless.
    console.error(
      JSON.stringify({
        event: 'doc_register_orphan_object',
        r2Key,
        sha256,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    throw err;
  }

  return {
    docRegisterId,
    docVersionId,
    revisionLetter,
    docNumber,
    sha256,
    createdAt: new Date().toISOString(),
  };
}
