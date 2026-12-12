/**
 * D1 query helpers for the EBATT-215 package-upgrade flow.
 *
 * Sprint 3 (EBATT-226) note: `getUpgradablePackageItems` returns the draft
 * projection only — `doc_register` carries no `source_state_json` column.
 * Per-DocType `sourceState` for the Pro-render is resolved client-side from
 * the project's canonical `project_contexts` row via
 * `src/lib/packages/source-state-resolver.ts`. The modal fetches the project
 * once via `GET /api/v1/projects/{id}`, reuses the result across the whole
 * upgrade batch, and feeds each draft + the project context into the resolver
 * before calling `producePDFForDocType`.
 *
 * Exposes four dependency-free primitives consumed by the Sprint 3 REST routes:
 *   - getUpgradablePackageItems — draft enumeration (S0/S1, tenant+user scoped).
 *   - recordPackageUpgrade      — inserts a package_purchases row with a
 *                                  30-day regeneration_expires_at timestamp.
 *   - isWithinRegenerationWindow — answers "is user still inside the free
 *                                  regeneration window for this project?".
 *   - atomicUpgradeAndDeduct    — orchestrates N Pro-upgrade saves followed
 *                                  by a single atomic D1 batch that deducts
 *                                  credits AND writes the package_purchases
 *                                  row (FR-price-8). A mid-upgrade save that
 *                                  throws short-circuits before the batch is
 *                                  dispatched — credits untouched, no
 *                                  package_purchases row inserted.
 *
 * D1 note: `db.batch([...])` executes its statements inside one implicit
 * SQLite transaction — any individual statement failing rolls back the rest.
 * The pre-batch saveGeneratedDocument calls (which perform their own R2 uploads
 * and D1 writes per EBATT-214 Sprint 3) cannot themselves be wrapped in the
 * batch because they contain awaits. Orphaned doc_versions rows from a
 * partially-completed sequence are tolerable — content-addressed R2 keys dedupe
 * and the user sees the partial revisions as regular drafts.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocType } from '@/lib/doc-register/types';
import { intToRevisionLetter } from '@/lib/doc-register/doc-number';
import {
  saveGeneratedDocument as defaultSaveGeneratedDocument,
  type SaveGeneratedDocumentParams,
  type SaveResult,
} from '@/lib/doc-register/save';
import type { DocumentSetDeductResult, PackageDraft } from './types';

// ---------------------------------------------------------------------------
// getUpgradablePackageItems
// ---------------------------------------------------------------------------

export interface GetUpgradablePackageItemsParams {
  db: D1Database;
  tenantId: string;
  projectId: string;
  userId: string;
}

interface DraftRow {
  id: string;
  doc_number: string;
  doc_type: string;
  title: string;
  current_status: string;
  current_rev: number;
  updated_at: number;
}

/**
 * Returns the project's draft documents (S0 or S1) owned by `userId` under
 * `tenantId`. These are the rows eligible for Pro upgrade.
 */
export async function getUpgradablePackageItems(
  p: GetUpgradablePackageItemsParams,
): Promise<PackageDraft[]> {
  const res = await p.db
    .prepare(
      `SELECT id, doc_number, doc_type, title, current_status, current_rev, updated_at
         FROM doc_register
        WHERE tenant_id = ? AND project_id = ? AND user_id = ?
          AND current_status IN ('S0','S1')
        ORDER BY updated_at DESC`,
    )
    .bind(p.tenantId, p.projectId, p.userId)
    .all<DraftRow>();

  const rows = res.results ?? [];
  return rows.map((r) => ({
    docRegisterId: r.id,
    docNumber: r.doc_number,
    docType: r.doc_type as DocType,
    title: r.title,
    currentStatus: r.current_status as 'S0' | 'S1',
    revisionLetter: intToRevisionLetter(r.current_rev),
    updatedAt: r.updated_at,
  }));
}

// ---------------------------------------------------------------------------
// getPackagePurchaseProject (EBATT-266 Sprint 2)
// ---------------------------------------------------------------------------

/**
 * Resolves the project_id for a package purchase, scoped to its owner.
 *
 * Used by the cover-attach route to rebuild the stored ZIP's R2 key
 * (`packages/{projectId}/{purchaseId}.zip`). The `user_id = ?` constraint means
 * a caller can only name their own purchase; the resolved projectId is then
 * passed through `verifyProjectContextOwnership` for the tenant boundary
 * (package_purchases carries no tenant_id column).
 *
 * Returns null when no matching row exists OR `project_id IS NULL` (legacy
 * pre-0031 rows) — neither can resolve to a key, so the route 404s by design.
 */
export async function getPackagePurchaseProject(
  db: D1Database,
  userId: string,
  purchaseId: number,
): Promise<{ projectId: string } | null> {
  const row = await db
    .prepare(
      `SELECT project_id FROM package_purchases
        WHERE id = ? AND user_id = ?
        LIMIT 1`,
    )
    .bind(purchaseId, userId)
    .first<{ project_id: string | null }>();

  if (!row || row.project_id == null) return null;
  return { projectId: row.project_id };
}

// ---------------------------------------------------------------------------
// recordPackageUpgrade
// ---------------------------------------------------------------------------

export interface RecordPackageUpgradeParams {
  db: D1Database;
  userId: string;
  projectId: string;
  creditsDeducted: number;
}

export interface RecordPackageUpgradeResult {
  purchaseId: number;
  regenerationExpiresAt: string;
  purchasedAt: string;
}

/**
 * Inserts a package_purchases row and returns the generated id +
 * regeneration_expires_at. Written as `datetime('now','+30 days')` so the
 * timestamp is authoritatively DB-computed in UTC.
 *
 * workflow_id is set to projectId — the legacy EBATT-053 design-package flow
 * requires it NOT NULL, but the upgrade flow does not own a workflow row. Using
 * projectId here is safe because workflow_id is only indexed, not FK-enforced.
 */
export async function recordPackageUpgrade(
  p: RecordPackageUpgradeParams,
): Promise<RecordPackageUpgradeResult> {
  const row = await p.db
    .prepare(
      `INSERT INTO package_purchases
         (user_id, workflow_id, project_id, purchase_type, credits_deducted,
          regeneration_expires_at, purchased_at)
       VALUES
         (?, ?, ?, 'credits', ?,
          datetime('now','+30 days'), datetime('now'))
       RETURNING id, regeneration_expires_at, purchased_at`,
    )
    .bind(p.userId, p.projectId, p.projectId, p.creditsDeducted)
    .first<{ id: number; regeneration_expires_at: string; purchased_at: string }>();

  if (!row) {
    throw new Error('recordPackageUpgrade: INSERT RETURNING produced no row');
  }
  return {
    purchaseId: row.id,
    regenerationExpiresAt: row.regeneration_expires_at,
    purchasedAt: row.purchased_at,
  };
}

// ---------------------------------------------------------------------------
// isWithinRegenerationWindow
// ---------------------------------------------------------------------------

export interface IsWithinRegenerationWindowParams {
  db: D1Database;
  userId: string;
  projectId: string;
  /** Defaults to `new Date()`. Tests inject deterministic values. */
  at?: Date;
}

export interface RegenerationWindowState {
  within: boolean;
  daysRemaining: number;
}

/**
 * Reads the most recent package_purchases row for (userId, projectId) and
 * reports whether `at` (default: now) is before regeneration_expires_at.
 */
export async function isWithinRegenerationWindow(
  p: IsWithinRegenerationWindowParams,
): Promise<RegenerationWindowState> {
  const row = await p.db
    .prepare(
      `SELECT regeneration_expires_at
         FROM package_purchases
        WHERE user_id = ? AND project_id = ?
          AND regeneration_expires_at IS NOT NULL
        ORDER BY purchased_at DESC
        LIMIT 1`,
    )
    .bind(p.userId, p.projectId)
    .first<{ regeneration_expires_at: string | null }>();

  if (!row || !row.regeneration_expires_at) {
    return { within: false, daysRemaining: 0 };
  }

  const expiresMs = parseSqlDatetimeUtc(row.regeneration_expires_at);
  const nowMs = (p.at ?? new Date()).getTime();
  const within = nowMs < expiresMs;
  const daysRemaining = within ? Math.max(0, Math.floor((expiresMs - nowMs) / 86_400_000)) : 0;
  return { within, daysRemaining };
}

function parseSqlDatetimeUtc(sqlDatetime: string): number {
  // SQLite datetime('now',...) → 'YYYY-MM-DD HH:MM:SS' (UTC). Coerce to ISO.
  return Date.parse(sqlDatetime.replace(' ', 'T') + 'Z');
}

// ---------------------------------------------------------------------------
// atomicUpgradeAndDeduct
// ---------------------------------------------------------------------------

export interface AtomicUpgradeItem {
  parentDocRegisterId: string;
  pdfBytes: ArrayBuffer;
  docType: DocType;
}

export interface AtomicUpgradeAndDeductParams {
  db: D1Database;
  r2: R2Bucket;
  tenantId: string;
  userId: string;
  projectId: string;
  creditsToDeduct: number;
  items: AtomicUpgradeItem[];
  /** EBATT-897: true records the purchase at 0 credits and reads no credit row. */
  waived?: boolean;
  /** Dependency injection for tests. Defaults to the real saveGeneratedDocument. */
  saveGeneratedDocumentImpl?: (params: SaveGeneratedDocumentParams) => Promise<SaveResult>;
}

export interface AtomicUpgradeAndDeductResult {
  purchaseId: number;
  regenerationExpiresAt: string;
  creditsDeducted: number;
  items: SaveResult[];
}

/**
 * Orchestrates a package upgrade:
 *   1. Pre-flight: find a credit row with `credits_remaining >= creditsToDeduct`
 *      (401/402 route-level handling if none found — this fn throws). Skipped on
 *      a site that waives credits (EBATT-897, `waived: true`), which reads no
 *      credit row and records the purchase at 0 credits.
 *   2. Call saveGeneratedDocument once per item (isProUpgrade=true, status=S3).
 *      Any throw here propagates out of the fn before any credit/purchase
 *      writes — the batch below is never dispatched.
 *   3. Run a single db.batch([...]) containing:
 *        a. UPDATE credits ... WHERE credits_remaining >= ? guarded deduct.
 *        b. INSERT INTO package_purchases ... RETURNING id.
 *      SQLite transactional semantics ensure both statements commit or both
 *      roll back (FR-price-8). On a waived site this step becomes a single
 *      0-credit INSERT and the batch is skipped.
 *
 * Note: the N saveGeneratedDocument writes are NOT inside the batch (they
 * contain awaits + R2 uploads). Their partial commits on mid-upgrade throw are
 * tolerated — the user simply sees new drafts appear, which is recoverable.
 * Credit integrity is the non-negotiable invariant and IS atomic via the batch.
 */
export async function atomicUpgradeAndDeduct(
  p: AtomicUpgradeAndDeductParams,
): Promise<AtomicUpgradeAndDeductResult> {
  const save = p.saveGeneratedDocumentImpl ?? defaultSaveGeneratedDocument;

  // (1) Find candidate credit row — skipped on a site that waives credits (EBATT-897).
  const creditRow = p.waived
    ? null
    : await p.db
        .prepare(
          `SELECT id, credits_remaining
             FROM credits
            WHERE user_id = ?
              AND credits_remaining >= ?
              AND (expires = FALSE OR expiry_date > datetime('now'))
            ORDER BY
              CASE WHEN expires = TRUE THEN expiry_date END ASC,
              granted_date ASC
            LIMIT 1`,
        )
        .bind(p.userId, p.creditsToDeduct)
        .first<{ id: number; credits_remaining: number }>();

  if (!p.waived && !creditRow) {
    throw new Error('Insufficient credits for package upgrade');
  }

  // (2) Sequential Pro-upgrade saves. A throw here stops everything — credits
  // stay intact because the batch below is never reached.
  const itemResults: SaveResult[] = [];
  for (const item of p.items) {
    const result = await save({
      db: p.db,
      r2: p.r2,
      tenantId: p.tenantId,
      userId: p.userId,
      projectId: p.projectId,
      docType: item.docType,
      pdfBytes: item.pdfBytes,
      status: 'S3',
      isProUpgrade: true,
      parentDocRegisterId: item.parentDocRegisterId,
    });
    itemResults.push(result);
  }

  // Only the waived path reaches here with no credit row.
  if (!creditRow) {
    return { ...(await insertWaivedUpgradePurchase(p)), items: itemResults };
  }

  // (3) Atomic batch: credit deduct + package_purchases insert.
  const batchStatements = [
    p.db
      .prepare(
        `UPDATE credits
            SET credits_used = credits_used + ?,
                credits_remaining = credits_remaining - ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND credits_remaining >= ?`,
      )
      .bind(p.creditsToDeduct, p.creditsToDeduct, creditRow.id, p.creditsToDeduct),
    p.db
      .prepare(
        `INSERT INTO package_purchases
           (user_id, workflow_id, project_id, purchase_type, credits_deducted,
            regeneration_expires_at, purchased_at)
         VALUES
           (?, ?, ?, 'credits', ?,
            datetime('now','+30 days'), datetime('now'))
         RETURNING id, regeneration_expires_at`,
      )
      .bind(p.userId, p.projectId, p.projectId, p.creditsToDeduct),
  ];
  const batchResults = await p.db.batch<
    Array<{ id: number; regeneration_expires_at: string }>
  >(batchStatements);

  const deductMeta = batchResults[0]?.meta;
  if (!deductMeta || (deductMeta.changes ?? 0) === 0) {
    // Guard failed: concurrent request depleted balance between pre-flight and
    // batch. Batch rolls back both statements — credits + purchase both intact.
    throw new Error('Credit deduction raced — balance depleted by concurrent request');
  }

  const purchaseRows = batchResults[1]?.results;
  const purchaseRow = Array.isArray(purchaseRows) ? purchaseRows[0] : undefined;
  if (!purchaseRow) {
    throw new Error('atomicUpgradeAndDeduct: package_purchases INSERT RETURNING produced no row');
  }

  return {
    purchaseId: purchaseRow.id,
    regenerationExpiresAt: purchaseRow.regeneration_expires_at,
    creditsDeducted: p.creditsToDeduct,
    items: itemResults,
  };
}

// ---------------------------------------------------------------------------
// atomicDeductForDocumentSet (EBATT-338)
// ---------------------------------------------------------------------------

export interface AtomicDeductForDocumentSetParams {
  db: D1Database;
  userId: string;
  projectId: string;
  creditsToDeduct: number;
  /** EBATT-897: true records the purchase at 0 credits and reads no credit row. */
  waived?: boolean;
}

/**
 * Atomically deducts `creditsToDeduct` credits and records a document-set
 * purchase — the credits-only checkout primitive for the full document-set
 * download (EBATT-338).
 *
 * Mirrors atomicUpgradeAndDeduct's guarded credit-deduct + package_purchases
 * insert, MINUS the saveGeneratedDocument writes (a document-set purchase
 * collates already-saved documents, generating none), so the whole operation
 * is a single atomic batch with no pre-batch save phase to short-circuit.
 *
 * Critically, the INSERT OMITS `regeneration_expires_at` (→ NULL) and the
 * `datetime('now','+30 days')` timestamp: document-set purchases are one-off
 * downloads that must stay OUT of the regeneration window
 * (`isWithinRegenerationWindow` filters `regeneration_expires_at IS NOT NULL`),
 * so leaving the column NULL is load-bearing per spec §2 — not an oversight.
 * `workflow_id` binds to `projectId` (NOT NULL, indexed-only) as in the
 * sibling functions; the document-set flow owns no workflow row.
 */
export async function atomicDeductForDocumentSet(
  p: AtomicDeductForDocumentSetParams,
): Promise<DocumentSetDeductResult> {
  if (p.waived) return insertWaivedDocumentSetPurchase(p);

  // (1) Find candidate credit row (same ordering as the proven upgrade path).
  const creditRow = await p.db
    .prepare(
      `SELECT id
         FROM credits
        WHERE user_id = ?
          AND credits_remaining >= ?
          AND (expires = FALSE OR expiry_date > datetime('now'))
        ORDER BY
          CASE WHEN expires = TRUE THEN expiry_date END ASC,
          granted_date ASC
        LIMIT 1`,
    )
    .bind(p.userId, p.creditsToDeduct)
    .first<{ id: number }>();

  if (!creditRow) {
    throw new Error('Insufficient credits for document set');
  }

  // (2) Atomic batch: guarded credit deduct + package_purchases insert. The
  // INSERT deliberately omits regeneration_expires_at (→ NULL) — see fn doc.
  const batchStatements = [
    p.db
      .prepare(
        `UPDATE credits
            SET credits_used = credits_used + ?,
                credits_remaining = credits_remaining - ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND credits_remaining >= ?`,
      )
      .bind(p.creditsToDeduct, p.creditsToDeduct, creditRow.id, p.creditsToDeduct),
    p.db
      .prepare(
        `INSERT INTO package_purchases
           (user_id, workflow_id, project_id, purchase_type, credits_deducted,
            purchased_at)
         VALUES
           (?, ?, ?, 'credits', ?, datetime('now'))
         RETURNING id`,
      )
      .bind(p.userId, p.projectId, p.projectId, p.creditsToDeduct),
  ];
  const batchResults = await p.db.batch<Array<{ id: number }>>(batchStatements);

  const deductMeta = batchResults[0]?.meta;
  if (!deductMeta || (deductMeta.changes ?? 0) === 0) {
    // Guard failed: a concurrent request depleted the balance between pre-flight
    // and batch. The batch rolls back both statements — credits + purchase intact.
    throw new Error('Credit deduction raced — balance depleted by concurrent request');
  }

  const purchaseRows = batchResults[1]?.results;
  const purchaseRow = Array.isArray(purchaseRows) ? purchaseRows[0] : undefined;
  if (!purchaseRow) {
    throw new Error('atomicDeductForDocumentSet: INSERT RETURNING produced no row');
  }

  return {
    purchaseId: purchaseRow.id,
    creditsDeducted: p.creditsToDeduct,
  };
}

/**
 * EBATT-897: a waived site records the document-set purchase at 0 credits and reads no credit
 * row. Same INSERT as the paid path (regeneration_expires_at stays NULL, see the fn above).
 */
async function insertWaivedDocumentSetPurchase(
  p: AtomicDeductForDocumentSetParams,
): Promise<DocumentSetDeductResult> {
  const row = await p.db
    .prepare(
      `INSERT INTO package_purchases
         (user_id, workflow_id, project_id, purchase_type, credits_deducted,
          purchased_at)
       VALUES
         (?, ?, ?, 'credits', 0, datetime('now'))
       RETURNING id`,
    )
    .bind(p.userId, p.projectId, p.projectId)
    .first<{ id: number }>();
  if (!row) throw new Error('atomicDeductForDocumentSet: INSERT RETURNING produced no row');
  return { purchaseId: row.id, creditsDeducted: 0 };
}

/**
 * EBATT-897: the upgrade purchase at 0 credits, with the same 30-day regeneration window.
 * The save writes above are unchanged; only the credit deduct is skipped.
 */
async function insertWaivedUpgradePurchase(
  p: AtomicUpgradeAndDeductParams,
): Promise<Omit<AtomicUpgradeAndDeductResult, 'items'>> {
  const row = await p.db
    .prepare(
      `INSERT INTO package_purchases
         (user_id, workflow_id, project_id, purchase_type, credits_deducted,
          regeneration_expires_at, purchased_at)
       VALUES
         (?, ?, ?, 'credits', 0,
          datetime('now','+30 days'), datetime('now'))
       RETURNING id, regeneration_expires_at`,
    )
    .bind(p.userId, p.projectId, p.projectId)
    .first<{ id: number; regeneration_expires_at: string }>();
  if (!row) throw new Error('atomicUpgradeAndDeduct: package_purchases INSERT RETURNING produced no row');
  return { purchaseId: row.id, regenerationExpiresAt: row.regeneration_expires_at, creditsDeducted: 0 };
}
