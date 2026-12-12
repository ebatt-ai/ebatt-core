/**
 * D1 CRUD functions for document register tables (EBATT-029A + EBATT-214 Sprint 1).
 * Raw SQL with parameter binding — no ORM.
 *
 * EBATT-214 Sprint 1: every exported function now requires a `tenantId`
 * parameter and adds `WHERE tenant_id = ?` scoping to all SELECT/UPDATE
 * paths. This closes the IDOR gap NFR-sec-3 by enforcing tenant isolation
 * at the D1 layer (previously only `project_id` was checked).
 *
 * Public-API parameter naming (Level-2 rename boundary, spec §9):
 *   - Row types use `user_id` (mirrors renamed D1 column).
 *   - Mapped-entry types expose `userId`.
 *   - The `CreateDocParams.createdBy` and `CreateVersionParams.createdBy`
 *     parameter names are RETAINED during the deprecation window so the
 *     three dormant API routes (`POST /api/v1/doc-register`,
 *     `…/[docId]/upload`, `…/[docId]/versions`) compile without churn.
 *     Internally these are mapped to the `user_id` column. A follow-up
 *     spec will migrate the parameter names to `userId`.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  DocRegisterRow,
  DocRegisterEntry,
  DocVersionRow,
  DocVersion,
  RevisionEventRow,
  DocStatus,
  DocType,
  DocOriginator,
  EventType,
  ChangeReasonCategory,
  TransitionResult,
  CreateVersionResult,
} from './types';
import { VALID_TRANSITIONS, STATUS_IMMUTABLE } from './types';
import { computeEventHash, getLatestEventHash } from './event-ledger';
import { intToRevisionLetter } from './doc-number';

// Re-export for backward compatibility (barrel exports via index.ts)
export { computeEventHash, getLatestEventHash };

// --- Validation helpers (EBATT-214 Sprint 1) ---

function assertTenantId(tenantId: string): void {
  if (!tenantId) {
    throw new Error('tenantId is required (tenant isolation, EBATT-214 NFR-sec-3)');
  }
}

function assertUserId(userId: string): void {
  if (!userId) {
    throw new Error('userId is required (no anonymous doc-register writes)');
  }
}

// --- Row mapping ---

function mapDocRow(row: DocRegisterRow): DocRegisterEntry {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    projectId: row.project_id,
    docNumber: row.doc_number,
    title: row.title,
    docType: row.doc_type as DocType,
    originator: row.originator as DocOriginator,
    currentRev: row.current_rev,
    currentStatus: row.current_status as DocStatus,
    userId: row.user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersionRow(row: DocVersionRow): DocVersion {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    docId: row.doc_id,
    revNumber: row.rev_number,
    status: row.status as DocStatus,
    sha256: row.sha256,
    r2Key: row.r2_key,
    fileSizeBytes: row.file_size_bytes,
    filename: row.filename,
    fileType: row.file_type,
    changeReason: row.change_reason,
    changeCategory: row.change_category as ChangeReasonCategory | null,
    isPro: row.is_pro ?? 0,
    sealedExternally: row.sealed_externally ?? 0,
    userId: row.user_id,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    uploadId: row.upload_id,
    createdAt: row.created_at,
  };
}

// --- Sequential doc number generation ---

/**
 * Generates the next sequential DOC-NNN number for a project under a tenant.
 * Uses MAX(doc_number) query with zero-padding to 3 digits.
 *
 * EBATT-215+ will replace this with the project-code-aware
 * `generateDocNumber` in `doc-number.ts`. This function is preserved for
 * legacy paths during the transition.
 */
export async function getNextDocNumber(
  db: D1Database,
  tenantId: string,
  projectId: string
): Promise<string> {
  assertTenantId(tenantId);
  const result = await db
    .prepare(
      'SELECT MAX(CAST(SUBSTR(doc_number, 5) AS INTEGER)) AS max_num FROM doc_register WHERE tenant_id = ? AND project_id = ?'
    )
    .bind(tenantId, projectId)
    .first<{ max_num: number | null }>();

  const nextNum = (result?.max_num ?? 0) + 1;
  return `DOC-${String(nextNum).padStart(3, '0')}`;
}

// --- Create document ---

export interface CreateDocParams {
  tenantId: string;
  projectId: string;
  title: string;
  docType: DocType;
  originator?: DocOriginator;
  /**
   * Owning user id. Parameter name retained during the Level-2 deprecation
   * window — internally maps to the renamed `user_id` column.
   */
  createdBy: string;
}

export async function createDocInRegister(
  db: D1Database,
  params: CreateDocParams
): Promise<DocRegisterEntry> {
  assertTenantId(params.tenantId);
  assertUserId(params.createdBy);

  const id = crypto.randomUUID();
  const docNumber = await getNextDocNumber(db, params.tenantId, params.projectId);
  const originator = params.originator ?? 'USER';

  const prevEventHash = await getLatestEventHash(db, params.projectId);
  const eventId = crypto.randomUUID();
  const eventPayload = JSON.stringify({
    docNumber,
    title: params.title,
    docType: params.docType,
    originator,
  });
  const eventHash = await computeEventHash(prevEventHash, eventPayload);

  const batch = [
    db
      .prepare(
        `INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'S0', ?)`
      )
      .bind(
        id,
        params.tenantId,
        params.projectId,
        docNumber,
        params.title,
        params.docType,
        originator,
        params.createdBy
      ),
    db
      .prepare(
        `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, 'DOC_CREATED', ?, ?, ?, ?)`
      )
      .bind(
        eventId,
        params.tenantId,
        params.projectId,
        id,
        eventPayload,
        params.createdBy,
        eventHash,
        prevEventHash
      ),
  ];

  await db.batch(batch);

  return {
    id,
    tenantId: params.tenantId,
    projectId: params.projectId,
    docNumber,
    title: params.title,
    docType: params.docType,
    originator,
    currentRev: 1,
    currentStatus: 'S0',
    userId: params.createdBy,
    createdAt: Math.floor(Date.now() / 1000),
    updatedAt: Math.floor(Date.now() / 1000),
  };
}

// --- Create version ---

export interface CreateVersionParams {
  tenantId: string;
  docId: string;
  projectId: string;
  sha256: string;
  r2Key: string;
  fileSizeBytes: number;
  filename: string;
  fileType: string;
  changeReason?: string;
  changeCategory?: ChangeReasonCategory;
  uploadId?: string;
  /**
   * Owning user id. Parameter name retained during the Level-2 deprecation
   * window — internally maps to the renamed `user_id` column.
   */
  createdBy: string;
}

export async function createDocVersion(
  db: D1Database,
  params: CreateVersionParams
): Promise<CreateVersionResult> {
  assertTenantId(params.tenantId);
  assertUserId(params.createdBy);

  const doc = await db
    .prepare(
      'SELECT current_rev, current_status FROM doc_register WHERE tenant_id = ? AND id = ? AND project_id = ?'
    )
    .bind(params.tenantId, params.docId, params.projectId)
    .first<{ current_rev: number; current_status: string }>();

  if (!doc) {
    return { success: false, error: 'Document not found' };
  }

  const currentStatus = doc.current_status as DocStatus;
  if (STATUS_IMMUTABLE[currentStatus]) {
    return {
      success: false,
      error: `Cannot create version: document is in immutable status ${currentStatus}`,
    };
  }

  const newRev = doc.current_rev + 1;
  const id = crypto.randomUUID();

  const prevEventHash = await getLatestEventHash(db, params.projectId);
  const eventId = crypto.randomUUID();
  const eventPayload = JSON.stringify({
    docId: params.docId,
    rev: newRev,
    sha256: params.sha256,
    changeReason: params.changeReason ?? null,
  });
  const eventHash = await computeEventHash(prevEventHash, eventPayload);

  const batch = [
    db
      .prepare(
        `INSERT INTO doc_versions (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, change_reason, change_category, user_id, upload_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        params.tenantId,
        params.docId,
        newRev,
        doc.current_status,
        params.sha256,
        params.r2Key,
        params.fileSizeBytes,
        params.filename,
        params.fileType,
        params.changeReason ?? null,
        params.changeCategory ?? null,
        params.createdBy,
        params.uploadId ?? null
      ),
    db
      .prepare(
        'UPDATE doc_register SET current_rev = ?, updated_at = unixepoch() WHERE tenant_id = ? AND id = ?'
      )
      .bind(newRev, params.tenantId, params.docId),
    db
      .prepare(
        `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, ?, 'VERSION_CREATED', ?, ?, ?, ?)`
      )
      .bind(
        eventId,
        params.tenantId,
        params.projectId,
        params.docId,
        id,
        eventPayload,
        params.createdBy,
        eventHash,
        prevEventHash
      ),
  ];

  await db.batch(batch);

  return {
    success: true,
    version: {
      id,
      tenantId: params.tenantId,
      docId: params.docId,
      revNumber: newRev,
      status: currentStatus,
      sha256: params.sha256,
      r2Key: params.r2Key,
      fileSizeBytes: params.fileSizeBytes,
      filename: params.filename,
      fileType: params.fileType,
      changeReason: params.changeReason ?? null,
      changeCategory: (params.changeCategory as ChangeReasonCategory) ?? null,
      isPro: 0,
      sealedExternally: 0,
      userId: params.createdBy,
      approvedBy: null,
      approvedAt: null,
      uploadId: params.uploadId ?? null,
      createdAt: Math.floor(Date.now() / 1000),
    },
  };
}

// --- List register ---

export async function listRegister(
  db: D1Database,
  tenantId: string,
  projectId: string
): Promise<DocRegisterEntry[]> {
  assertTenantId(tenantId);
  const { results } = await db
    .prepare(
      'SELECT * FROM doc_register WHERE tenant_id = ? AND project_id = ? ORDER BY doc_number ASC'
    )
    .bind(tenantId, projectId)
    .all<DocRegisterRow>();

  return (results ?? []).map(mapDocRow);
}

// --- List register: ownership-scoped (EBATT-504) ---

/**
 * Dual-namespace ownership join for `doc_register` (EBATT-504, plan item P03).
 *
 * SHAPE. Per the operator's Decision-point-2 ruling: LEFT JOIN both project
 * namespaces, COALESCE to ONE owner, then require that owner to equal the caller.
 * This is NOT the rejected fallback option (c): the arms collapse into a single
 * owner candidate BEFORE any comparison, so a denial in one table is never retried
 * in the other. Precedent: getPackageOwnerUserId (design-package/package-queries.ts:155).
 *
 * NAMESPACE, RECORDED. Unlike project_knowledge (no FK) and threads/messages (FK
 * dropped by 0055), doc_register.project_id HAS an enforced FK to
 * project_contexts(id) (migrations/0068…:51, preserved from 0030…:78; D1 enforces
 * FKs — 0055's header records D1_ERROR: FOREIGN KEY constraint failed, #333). The
 * workflow arm is therefore expected to be unreachable for THIS table. It is kept
 * because the ruling is the ruling, and because leg RA-504d measures the claim
 * instead of trusting it. If RA-504d ever goes red, this comment is what was wrong.
 *
 * TENANT. project_workflows has no tenant_id column (migrations/0014…), so the
 * workflow arm reaches the tenant through users.tenant_id (0004…:33) and yields
 * `pwu.id` rather than `pw.user_id`, so a tenant mismatch NULLs the arm instead of
 * leaking past it. Same technique as verifyProjectWorkflowOwnership (ownership.ts:56).
 *
 * CONSUMERS: listRegisterForUser (EBATT-504) and transitionDocStatus (EBATT-513).
 */
export const DOC_REGISTER_OWNER_JOIN =
  ' LEFT JOIN project_contexts  pc  ON pc.id  = dr.project_id AND pc.tenant_id = ?' +
  ' LEFT JOIN project_workflows pw  ON pw.id  = dr.project_id' +
  ' LEFT JOIN users             pwu ON pwu.id = pw.user_id    AND pwu.tenant_id = ?';

/** Fail-closed: COALESCE yields NULL when neither arm resolves, and NULL never
 *  equals a session user id. Appended LAST and unconditionally. */
export const DOC_REGISTER_OWNER_PREDICATE =
  ' AND COALESCE(pc.user_id, pwu.id) = ?';

/**
 * Ownership-scoped `listRegister` (EBATT-504). Returns the register for a project
 * the caller owns, and an EMPTY ARRAY for one they do not — the predicate is in the
 * SQL, so a future caller that forgets a gate still discloses nothing.
 *
 * `listRegister` above is retained unchanged for its two non-P03 callers; see
 * SPEC §2.4 and §9.2.
 *
 * Parameter order mirrors the EBATT-499 primitives and `listRegister` so call sites
 * read alike. The BIND order deliberately differs from it — the two JOIN
 * placeholders precede the WHERE placeholders, hence
 * `(tenantId, tenantId, tenantId, projectId, userId)`. Do not "tidy" the binds to
 * match the signature: a transposition still type-checks.
 *
 * `SELECT dr.*` (not `SELECT *`) keeps the returned shape exactly `DocRegisterRow`;
 * no joined column reaches `mapDocRow`.
 */
export async function listRegisterForUser(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string
): Promise<DocRegisterEntry[]> {
  assertTenantId(tenantId);
  const { results } = await db
    .prepare(
      'SELECT dr.* FROM doc_register dr' +
        DOC_REGISTER_OWNER_JOIN +
        ' WHERE dr.tenant_id = ? AND dr.project_id = ?' +
        DOC_REGISTER_OWNER_PREDICATE +
        ' ORDER BY dr.doc_number ASC'
    )
    // Placeholders in statement order: pc.tenant_id, pwu.tenant_id, dr.tenant_id,
    // dr.project_id, COALESCE owner.
    .bind(tenantId, tenantId, tenantId, projectId, userId)
    .all<DocRegisterRow>();

  return (results ?? []).map(mapDocRow);
}

// --- Get document with versions ---

export async function getDocWithVersions(
  db: D1Database,
  tenantId: string,
  docId: string,
  projectId: string
): Promise<{ doc: DocRegisterEntry; versions: DocVersion[] } | null> {
  assertTenantId(tenantId);
  const docRow = await db
    .prepare(
      'SELECT * FROM doc_register WHERE tenant_id = ? AND id = ? AND project_id = ?'
    )
    .bind(tenantId, docId, projectId)
    .first<DocRegisterRow>();

  if (!docRow) return null;

  const { results } = await db
    .prepare(
      'SELECT * FROM doc_versions WHERE tenant_id = ? AND doc_id = ? ORDER BY rev_number DESC'
    )
    .bind(tenantId, docId)
    .all<DocVersionRow>();

  return {
    doc: mapDocRow(docRow),
    versions: (results ?? []).map(mapVersionRow),
  };
}

// --- Transition status ---

/**
 * Transition a document's status and append a STATUS_CHANGED ledger event.
 *
 * OWNERSHIP (EBATT-513, plan item P05). The document is read only if the caller
 * owns its project, resolved through DOC_REGISTER_OWNER_JOIN — the same
 * dual-namespace COALESCE as listRegisterForUser (Decision-point-2 ruling,
 * EBATT-504 SPEC §2.3). Never through doc_register.user_id: that column is the
 * row CREATOR (save.ts:179-190), not the project owner.
 *
 * ONE MESSAGE. A non-owner, a doc outside the project and a doc outside the
 * tenant all return the same 'Document not found (tenant/project mismatch)', so
 * the result is no ownership oracle. The text is unchanged on purpose.
 *
 * `userId` is BOTH the ownership subject and revision_events.actor_id. One
 * parameter, deliberately: the ledger cannot record an actor other than the
 * principal whose ownership was just checked. (It was `actorId`; position and
 * type are unchanged, so both callers compile untouched — SPEC §2.4.)
 *
 * The UPDATEs key on (tenant_id, id) only. That suffices: id is the PK and the
 * SELECT has already bound it to an owned project, and no code path reassigns
 * project_contexts.user_id (SPEC §2.4).
 */
export async function transitionDocStatus(
  db: D1Database,
  tenantId: string,
  docId: string,
  projectId: string,
  targetStatus: DocStatus,
  userId: string
): Promise<TransitionResult> {
  assertTenantId(tenantId);
  assertUserId(userId);
  const doc = await db
    .prepare(
      'SELECT dr.current_status, dr.current_rev FROM doc_register dr' +
        DOC_REGISTER_OWNER_JOIN +
        ' WHERE dr.tenant_id = ? AND dr.id = ? AND dr.project_id = ?' +
        DOC_REGISTER_OWNER_PREDICATE
    )
    // Placeholders in statement order: pc.tenant_id, pwu.tenant_id, dr.tenant_id,
    // dr.id, dr.project_id, COALESCE owner. Do not "tidy" the binds to match the
    // signature: a transposition still type-checks.
    .bind(tenantId, tenantId, tenantId, docId, projectId, userId)
    .first<{ current_status: string; current_rev: number }>();

  if (!doc) return { success: false, error: 'Document not found (tenant/project mismatch)' };

  const currentStatus = doc.current_status as DocStatus;
  const allowed = VALID_TRANSITIONS[currentStatus];
  if (!allowed.includes(targetStatus)) {
    return {
      success: false,
      error: `Cannot transition from ${currentStatus} to ${targetStatus}`,
    };
  }

  const prevEventHash = await getLatestEventHash(db, projectId);
  const eventId = crypto.randomUUID();
  const eventType: EventType = 'STATUS_CHANGED';
  const payload = JSON.stringify({
    from: currentStatus,
    to: targetStatus,
    rev: doc.current_rev,
  });
  const eventHash = await computeEventHash(prevEventHash, payload);

  const batch = [
    db
      .prepare(
        'UPDATE doc_register SET current_status = ?, updated_at = unixepoch() WHERE tenant_id = ? AND id = ?'
      )
      .bind(targetStatus, tenantId, docId),
    db
      .prepare(
        'UPDATE doc_versions SET status = ? WHERE tenant_id = ? AND doc_id = ? AND rev_number = ?'
      )
      .bind(targetStatus, tenantId, docId, doc.current_rev),
    db
      .prepare(
        `INSERT INTO revision_events (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        eventId,
        tenantId,
        projectId,
        docId,
        eventType,
        payload,
        userId,
        eventHash,
        prevEventHash
      ),
  ];

  await db.batch(batch);
  return { success: true };
}

// --- Get events for a project ---

export async function getProjectEvents(
  db: D1Database,
  tenantId: string,
  projectId: string
): Promise<RevisionEventRow[]> {
  assertTenantId(tenantId);
  const { results } = await db
    .prepare(
      'SELECT * FROM revision_events WHERE tenant_id = ? AND project_id = ? ORDER BY created_at ASC'
    )
    .bind(tenantId, projectId)
    .all<RevisionEventRow>();

  return results ?? [];
}

// --- DocumentsCard query (EBATT-214 Sprint 4) ---

/**
 * Row shape returned to the DocumentsCard on /projects/[id].
 * Pure-presentation: includes pre-computed `revisionLetter` (base-26) and an
 * empty-string-safe `latestVersionSha256` (LEFT JOIN tolerates missing rows).
 */
export interface DocumentsCardRow {
  id: string;
  docNumber: string;
  title: string;
  docType: DocType;
  originator: DocOriginator; // EBATT-337 Sprint 1 — distinguishes generated (SYSTEM) vs uploaded
  currentRev: number;
  revisionLetter: string;
  currentStatus: DocStatus;
  updatedAt: number;
  latestVersionSha256: string;
  latestVersionSealedExternally: number;
}

interface DocumentsCardDbRow {
  id: string;
  doc_number: string;
  title: string;
  doc_type: string;
  originator: string;
  current_rev: number;
  current_status: string;
  updated_at: number;
  latest_version_sha256: string | null;
  latest_version_sealed_externally: number | null;
}

export interface GetDocumentsByProjectForCardOpts {
  limit?: number;
}

/**
 * Pre-fetch documents for the DocumentsCard (EBATT-214 Sprint 4).
 *
 * - Scoped by (tenant_id, project_id) — leverages
 *   `idx_doc_register_tenant_project` from Sprint 1 for NFR-sec-3.
 * - Excludes soft-deleted rows (`current_status != 'S5'`).
 * - Joins `doc_versions` on `rev_number = current_rev` to surface the
 *   latest sha256 for future UX (diff links etc.). Empty string tolerated
 *   for legacy rows with no matching version.
 * - `limit` clamped at 500 defensively (NFR-sec).
 */
export async function getDocumentsByProjectForCard(
  db: D1Database,
  tenantId: string,
  projectId: string,
  opts: GetDocumentsByProjectForCardOpts = {}
): Promise<DocumentsCardRow[]> {
  assertTenantId(tenantId);
  const rawLimit = opts.limit ?? 50;
  const limit = Math.max(1, Math.min(rawLimit, 500));

  const { results } = await db
    .prepare(
      `SELECT
         r.id, r.doc_number, r.title, r.doc_type, r.originator, r.current_rev,
         r.current_status, r.updated_at,
         v.sha256 AS latest_version_sha256,
         v.sealed_externally AS latest_version_sealed_externally
       FROM doc_register r
       LEFT JOIN doc_versions v
         ON v.doc_id = r.id AND v.rev_number = r.current_rev
       WHERE r.tenant_id = ? AND r.project_id = ? AND r.current_status != 'S5'
       ORDER BY r.updated_at DESC
       LIMIT ?`
    )
    .bind(tenantId, projectId, limit)
    .all<DocumentsCardDbRow>();

  return (results ?? []).map((row) => ({
    id: row.id,
    docNumber: row.doc_number,
    title: row.title,
    docType: row.doc_type as DocType,
    originator: row.originator as DocOriginator,
    currentRev: row.current_rev,
    revisionLetter: intToRevisionLetter(row.current_rev),
    currentStatus: row.current_status as DocStatus,
    updatedAt: row.updated_at,
    latestVersionSha256: row.latest_version_sha256 ?? '',
    latestVersionSealedExternally: row.latest_version_sealed_externally ?? 0,
  }));
}
