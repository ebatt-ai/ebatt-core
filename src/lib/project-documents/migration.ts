/**
 * One-shot legacy-upload unification helper (EBATT-219 Sprint 3, FR-arch-3).
 *
 * Backfills historical `project_document_uploads` rows (legacy EBATT-052 table,
 * migration 0015) into the canonical EBATT-029A `doc_register` / `doc_versions`
 * lifecycle, then stamps each legacy row with the new `doc_register.id` via the
 * `superseded_by_doc_register_id` column added in migration 0051.
 *
 * Design notes (see docs/plans/EBATT-219-sprint3-implementation-plan.md):
 *   - Content-addressed R2 reuse: the legacy `r2_key` already points at the
 *     stored blob, so the new `doc_versions` row references the SAME object.
 *     Zero R2 PUTs. We only `get()` the object to compute its sha256.
 *   - Per-row 3-statement `db.batch` (INSERT doc_register, INSERT doc_versions,
 *     UPDATE legacy row). D1 batches run as an implicit transaction, so a row
 *     either fully migrates or not at all.
 *   - Best-effort: a per-row failure is appended to `errors[]` and the walk
 *     continues. The legacy row is left un-superseded so a later re-run retries it.
 *   - Idempotent: rows that already carry `superseded_by_doc_register_id` are
 *     counted as `skipped` and never re-migrated.
 *   - No `revision_events` ledger row is written for migrated docs (per SPEC
 *     §4.2's 3-statement contract). Migrated docs are therefore invisible to
 *     verifyEventChain by design — documented as a trade-off in the ADR.
 *
 * The legacy→canonical field mapping is the central design decision (Risk R1):
 * legacy rows lack project_id / tenant_id / doc_number / title / doc_type /
 * sha256, so each is synthesized. project_id is resolved from the legacy
 * `workflow_id` (which IS a `project_workflows.id`); rows whose project or
 * tenant cannot be resolved soundly are reported as errors rather than
 * fabricated (honouring the spec's "do not fabricate project/tenant" mandate).
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

/** Why a single legacy row could not be migrated. */
export type MigrateErrorReason =
  | 'project_unresolvable'
  | 'tenant_unresolvable'
  | 'r2_object_missing'
  | 'doc_register_insert_failed';

export interface MigrateLegacyUploadError {
  uploadId: string;
  reason: MigrateErrorReason;
  detail?: string;
}

export interface MigrateLegacyUploadsParams {
  db: D1Database;
  /** The ebatt-project-docs bucket (env.PROJECT_DOCS) — legacy uploads live here. */
  r2: R2Bucket;
  /** When true, walk + count only; write nothing. Defaults to true at the route layer. */
  dryRun?: boolean;
}

export interface MigrateLegacyUploadsResult {
  scanned: number;
  migrated: number;
  /** Rows already superseded by a prior run (idempotent skip). */
  skipped: number;
  dryRun: boolean;
  errors: MigrateLegacyUploadError[];
}

interface LegacyUploadRow {
  id: string;
  user_id: string;
  workflow_id: string | null;
  filename: string;
  file_type: string;
  r2_key: string;
  file_size_bytes: number;
  superseded_by_doc_register_id: string | null;
}

/** Hex-encode an ArrayBuffer of SHA-256 digest bytes. */
function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Migrate every un-superseded legacy upload into doc_register/doc_versions.
 * Safe to re-run: already-migrated rows are skipped.
 */
export async function migrateLegacyUploadsToDocRegister(
  params: MigrateLegacyUploadsParams,
): Promise<MigrateLegacyUploadsResult> {
  const { db, r2 } = params;
  const dryRun = params.dryRun ?? true;

  const result: MigrateLegacyUploadsResult = {
    scanned: 0,
    migrated: 0,
    skipped: 0,
    dryRun,
    errors: [],
  };

  // Walk ALL rows (not just IS NULL) so idempotent re-runs can report `skipped`.
  const rows = await db
    .prepare(
      `SELECT id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes,
              superseded_by_doc_register_id
         FROM project_document_uploads`,
    )
    .all<LegacyUploadRow>();

  const legacyRows = rows.results ?? [];

  for (const row of legacyRows) {
    result.scanned += 1;

    // Idempotent skip: already migrated by a prior run.
    if (row.superseded_by_doc_register_id) {
      result.skipped += 1;
      continue;
    }

    // Dry run: count only, no resolution, no writes.
    if (dryRun) {
      continue;
    }

    // 1. Resolve tenant_id via the owning user.
    const userRow = await db
      .prepare('SELECT tenant_id FROM users WHERE id = ?')
      .bind(row.user_id)
      .first<{ tenant_id: string | null }>();
    if (!userRow || !userRow.tenant_id) {
      result.errors.push({ uploadId: row.id, reason: 'tenant_unresolvable' });
      continue;
    }
    const tenantId = userRow.tenant_id;

    // 2. Resolve project_id from the legacy workflow_id. Legacy rows with a
    //    NULL or dangling workflow_id are reported, not fabricated (Risk R1 / F1).
    if (!row.workflow_id) {
      result.errors.push({ uploadId: row.id, reason: 'project_unresolvable' });
      continue;
    }
    const projectRow = await db
      .prepare('SELECT id FROM project_workflows WHERE id = ?')
      .bind(row.workflow_id)
      .first<{ id: string }>();
    if (!projectRow) {
      result.errors.push({ uploadId: row.id, reason: 'project_unresolvable' });
      continue;
    }
    const projectId = projectRow.id;

    // 3. Compute sha256 from the existing content-addressed R2 object (no PUT).
    const object = await r2.get(row.r2_key);
    if (!object) {
      result.errors.push({ uploadId: row.id, reason: 'r2_object_missing' });
      continue;
    }
    const sha256 = toHex(await crypto.subtle.digest('SHA-256', await object.arrayBuffer()));

    // 4. Synthesize identifiers. doc_number carries a UUID component to satisfy
    //    UNIQUE(project_id, doc_number) without a per-project sequence read.
    const docRegisterId = crypto.randomUUID();
    const docVersionId = crypto.randomUUID();
    const docNumber = `DATASHEET-${crypto.randomUUID().slice(0, 8)}`;

    // 5. Per-row 3-statement batch. Column lists mirror the live save.ts INSERTs
    //    (src/lib/doc-register/save.ts) — current_rev=1, status S0, originator USER.
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO doc_register
               (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id)
             VALUES (?, ?, ?, ?, ?, 'DATASHEET', 'USER', 1, 'S0', ?)`,
          )
          .bind(docRegisterId, tenantId, projectId, docNumber, row.filename, row.user_id),
        db
          .prepare(
            `INSERT INTO doc_versions
               (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, user_id, is_pro, sealed_externally, change_reason)
             VALUES (?, ?, ?, 1, 'S0', ?, ?, ?, ?, ?, ?, 0, 0, 'legacy-upload-migration')`,
          )
          .bind(
            docVersionId,
            tenantId,
            docRegisterId,
            sha256,
            row.r2_key,
            row.file_size_bytes,
            row.filename,
            row.file_type,
            row.user_id,
          ),
        db
          .prepare(
            `UPDATE project_document_uploads
                SET superseded_by_doc_register_id = ?
              WHERE id = ?`,
          )
          .bind(docRegisterId, row.id),
      ]);
      result.migrated += 1;
    } catch (err) {
      result.errors.push({
        uploadId: row.id,
        reason: 'doc_register_insert_failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}
