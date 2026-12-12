/**
 * generateDocNumber — produces `<PROJECT_CODE>-<DOCTYPE>-<NNN>` document
 * numbers scoped by (tenant_id, project_id, doc_type). EBATT-214 Sprint 2.
 *
 * Algorithm:
 *   1. SELECT project_code FROM project_contexts WHERE id=? AND tenant_id=?
 *      — throws if the project is not visible under the supplied tenant.
 *   2. SELECT COUNT(*) AS n FROM doc_register
 *        WHERE tenant_id=? AND project_id=? AND doc_type=?
 *      — seq = n + 1. COUNT(*) intentionally includes soft-deleted rows
 *      (current_status='S5') so freed numbers are not reused.
 *   3. Format `<code>-<docType>-<zero-padded-3-seq>`.
 *
 * Collision handling (TOCTOU on concurrent writes):
 *   The table has UNIQUE(project_id, doc_number). If the caller (save
 *   orchestrator in Sprint 3) hits a UNIQUE violation on INSERT, it MUST
 *   re-invoke generateDocNumber once with a fresh COUNT and retry. The
 *   probability is negligible at current traffic (<100 saves/day per
 *   CLAUDE.md); revisit if >10 saves/sec.
 *
 * intToRevisionLetter:
 *   Base-26 mapping with A=1. 1→A, 26→Z, 27→AA, 52→AZ, 53→BA, 703→AAA.
 *   Used by the save orchestrator to render `revisionLetter` from the
 *   numeric `current_rev` column. Kept here (not in queries.ts) because it
 *   is a pure function with no D1 dependency.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { DocType } from './types';

export interface GenerateDocNumberInput {
  db: D1Database;
  tenantId: string;
  projectId: string;
  docType: DocType;
}

export interface GenerateDocNumberResult {
  projectCode: string;
  docNumber: string;
  seq: number;
}

export async function generateDocNumber(
  input: GenerateDocNumberInput,
): Promise<GenerateDocNumberResult> {
  const { db, tenantId, projectId, docType } = input;

  // Step 1 — resolve project_code under (tenant, project)
  const projectRow = await db
    .prepare(
      'SELECT project_code FROM project_contexts WHERE id = ? AND tenant_id = ?',
    )
    .bind(projectId, tenantId)
    .first<{ project_code: string | null }>();

  if (!projectRow || !projectRow.project_code) {
    throw new Error(
      `project_code not found for project ${projectId} under tenant ${tenantId}`,
    );
  }
  const projectCode = projectRow.project_code;

  // Step 2 — count existing docs of this type under (tenant, project)
  const countRow = await db
    .prepare(
      'SELECT COUNT(*) AS n FROM doc_register WHERE tenant_id = ? AND project_id = ? AND doc_type = ?',
    )
    .bind(tenantId, projectId, docType)
    .first<{ n: number | null }>();

  const count = countRow?.n ?? 0;
  const seq = count + 1;

  // Step 3 — format
  const padded = String(seq).padStart(3, '0');
  const docNumber = `${projectCode}-${docType}-${padded}`;

  return { projectCode, docNumber, seq };
}

/**
 * Map a 1-indexed revision integer to an uppercase base-26 letter sequence.
 * A=1, Z=26, AA=27, AZ=52, BA=53, AAA=703.
 *
 * @throws if `n < 1`.
 */
export function intToRevisionLetter(n: number): string {
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`intToRevisionLetter requires n >= 1 integer (got ${n})`);
  }
  let result = '';
  let remaining = n;
  while (remaining > 0) {
    const digit = (remaining - 1) % 26;
    result = String.fromCharCode(65 + digit) + result;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return result;
}
