/**
 * EBATT-200: ProjectContext D1 CRUD + granular update helpers.
 * EBATT-673 (MT-P1B-S2): every read/update is scoped by `orgScope` from
 * `@/lib/data/project-scope`; a bare user id means the legacy creator rule (`user_id = ?`).
 * Never expose a read without a scope.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  ProjectContext,
  ProjectContextPatch,
  ProjectContextSummary,
  WorkflowStage,
  StageStatus,
} from './types';
import type { ProjectContextListInput } from './schemas';
import { camelToColumn, isJsonColumn, hydrate, hydrateSummary } from './hydrate';
import type { ProjectContextRow, ProjectContextSummaryRow } from './hydrate';
import { deriveStageStatuses } from './stage-backfill';
import { DRAFT_IS_EMPTY_SQL } from './draft-project';
import { isPriceAged } from '@/lib/dc-systems/pick-price';
import { orgScope, type ProjectScopeInput } from '@/lib/data/project-scope';

// MOVED (EBATT-673, spec §4.3): `createProjectContext` and its fallback code generator now live
// in `./create.ts`; callers keep importing it from here (and from `./index`).
export { createProjectContext } from './create';

/**
 * EBATT-545 (D5; EBATT-248 stale): the IEEE 485 result and battery selection a saved layout
 * stands on. Migration 0078's seed, the stamp and the read all use this expression, so equal
 * pairs compare equal; JSON 'null' and SQL NULL are one value.
 */
function layoutBasisSql(ieee485: string, battery: string): string {
  return `json_array(NULLIF(${ieee485}, 'null'), NULLIF(${battery}, 'null'))`;
}

/**
 * EBATT-545 (D5): the project row plus the evidence held in other tables, in ONE statement.
 * doc_register is read through its (tenant_id, project_id) index; archived (S5) documents are
 * not evidence. An RFQ counts once sent and not cancelled. A saved layout is stale when its
 * basis differs from the current pair (EBATT-248 under D5). EBATT-673: the caller supplies the
 * org predicate on alias `pc`.
 */
function projectWithEvidenceSql(orgSql: string): string {
  return `SELECT pc.*,
  (SELECT group_concat(DISTINCT dr.doc_type) FROM doc_register dr
    WHERE dr.tenant_id = pc.tenant_id AND dr.project_id = pc.id AND dr.current_status != 'S5') AS evidence_doc_types,
  EXISTS (SELECT 1 FROM quote_requests q
    WHERE q.project_id = pc.id AND q.user_id = pc.user_id
      AND q.sent_at IS NOT NULL AND q.status != 'cancelled') AS evidence_rfq_sent,
  EXISTS (SELECT 1 FROM design_packages d
    WHERE d.project_id = pc.id AND d.status = 'COMPLETE') AS evidence_package_complete,
  (pc.layout_basis_json IS NOT NULL
    AND pc.layout_basis_json != ${layoutBasisSql('pc.ieee485_result_json', 'pc.selected_battery_json')}) AS evidence_layout_stale
  FROM project_contexts pc WHERE pc.id = ? AND ${orgSql}`;
}

interface ProjectEvidenceRow extends ProjectContextRow {
  evidence_doc_types: string | null;
  evidence_rfq_sent: number;
  evidence_package_complete: number;
  evidence_layout_stale: number;
}

/** A4 (EBATT-709): the five pick-level price keys OD-37 removes, named once. */
const PICK_PRICE_KEYS = ['estimatedLandedCost', 'landedCostCurrency', 'landedCostCurrencyConversion', 'deliveryCostFactor', 'priceIndicative'] as const;
/** One stored pick with OD-37 applied at read time; the argument is never mutated. */
function withholdPick(pick: unknown, now: Date): unknown {
  if (pick === null || typeof pick !== 'object' || Array.isArray(pick)) return pick;
  const p = pick as Record<string, unknown>;
  const vintage = typeof p.dataVintage === 'string' ? p.dataVintage : '';
  if (!isPriceAged(vintage, now)) return p;
  const out: Record<string, unknown> = { ...p, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system = p.system;
  if (system !== null && typeof system === 'object' && !Array.isArray(system)) {
    const s: Record<string, unknown> = { ...(system as Record<string, unknown>) };
    delete s.totalPrice;
    delete s.currencyType;    out.system = s;
  }
  return out;
}
/** A4 (EBATT-709): withhold an aged stored price on every pick a read returns — the flat snapshot
 *  both writers store, plus a nested `recommendation` echo. The stored JSON is never rewritten. */
function withholdAgedStoredPicks(v: unknown, now: Date): unknown {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = { ...o, cheapest: withholdPick(o.cheapest, now), smallest: withholdPick(o.smallest, now) };
  const rec = o.recommendation;
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) return out;
  const r = rec as Record<string, unknown>;
  return { ...out, recommendation: { ...r, cheapest: withholdPick(r.cheapest, now), smallest: withholdPick(r.smallest, now) } };
}
/**
 * Get a single ProjectContext by ID (org- or creator-scoped), its stage statuses derived from
 * evidence. A bare user id is the creator rule.
 */
export async function getProjectContext(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
): Promise<ProjectContext | null> {
  const read = orgScope('pc', who);
  const row = await db
    .prepare(projectWithEvidenceSql(read.orgSql))
    .bind(id, ...read.orgParams)
    .first<ProjectEvidenceRow>();
  if (!row) return null;
  const hydrated = hydrate(row);
  // A4 (EBATT-709): OD-37 at read time; the stored JSON is not rewritten.
  hydrated.dcSystemResult = withholdAgedStoredPicks(hydrated.dcSystemResult, new Date());
  // EBATT-545 (D5): derived from evidence on every read; the stored map is not consulted.
  hydrated.stageStatuses = deriveStageStatuses(hydrated, {
    filedDocTypes: row.evidence_doc_types ? row.evidence_doc_types.split(',') : [],
    rfqSent: Boolean(row.evidence_rfq_sent),
    packageComplete: Boolean(row.evidence_package_complete),
    layoutStale: Boolean(row.evidence_layout_stale),
  }) as Record<WorkflowStage, StageStatus>;
  return hydrated;
}

/** List ProjectContextSummary records visible to the scope. A bare user id is the creator rule. */
export async function listProjectContexts(
  db: D1Database,
  who: ProjectScopeInput,
  opts: ProjectContextListInput,
): Promise<{ items: ProjectContextSummary[]; total: number }> {
  const archiveFilter = opts.includeArchived ? '' : 'AND archived_at IS NULL';
  const read = orgScope('project_contexts', who);
  const countResult = await db
    .prepare(`SELECT COUNT(*) as count FROM project_contexts WHERE ${read.orgSql} ${archiveFilter}`)
    .bind(...read.orgParams)
    .first<{ count: number }>();
  const total = countResult?.count ?? 0;
  const rows = await db
    .prepare(
      `SELECT id, name, application, project_type, project_code, stage, updated_at, archived_at, is_default,
              (is_default = 1 AND ${DRAFT_IS_EMPTY_SQL}) AS is_draft
       FROM project_contexts
       WHERE ${read.orgSql} ${archiveFilter}
       ORDER BY updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...read.orgParams, opts.limit, opts.offset)
    .all<ProjectContextSummaryRow>();
  return { items: (rows.results ?? []).map(hydrateSummary), total };
}

/**
 * A layout write records the pair it was generated against (the values AFTER this patch);
 * an emptied layout clears it. SQLite evaluates SET expressions against the pre-update row,
 * so a pair member this same patch writes is bound from the patch.
 */
function pushLayoutBasis(
  patch: ProjectContextPatch,
  setClauses: string[],
  params: unknown[],
): void {
  if (!Array.isArray(patch.cabinetPlacements)) return;
  if (patch.cabinetPlacements.length === 0) {
    setClauses.push('layout_basis_json = NULL');
    return;
  }
  const member = (key: 'ieee485Result' | 'selectedBattery', column: string): string => {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) return column;
    params.push(JSON.stringify(patch[key]));
    return '?';
  };
  const ieee485 = member('ieee485Result', 'ieee485_result_json');
  const battery = member('selectedBattery', 'selected_battery_json');
  setClauses.push(`layout_basis_json = ${layoutBasisSql(ieee485, battery)}`);
}

/**
 * Patch arbitrary fields on a ProjectContext. Returns updated record, or null when the write
 * clause matches no row (not visible, or a read-only role). A bare user id is the creator rule.
 */
export async function patchProjectContext(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
  patch: ProjectContextPatch,
): Promise<ProjectContext | null> {
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const [key, value] of Object.entries(patch)) {
    // EBATT-545 (D5): stage statuses are derived on read and never written. The schema
    // still accepts the key (cached client bundles send it); it is dropped here.
    if (key === 'stageStatuses') continue;
    const column = camelToColumn[key];
    if (!column) continue;

    if (key === 'stage') {
      setClauses.push('stage = MAX(stage, ?)');
      params.push(value);
    } else if (isJsonColumn(column)) {
      setClauses.push(`${column} = ?`);
      params.push(JSON.stringify(value));
      // EBATT-684 (§4.5): a new DCSC selection is not derived from an earlier escalation, so a
      // later RFQ must not inherit the old origin. `dcSystemResult: null` also lands here.
      if (key === 'dcSystemResult') {
        setClauses.push('dc_origin_standard_system_id = NULL', 'dc_origin_standard_system_version = NULL');
      }
    } else {
      setClauses.push(`${column} = ?`);
      params.push(value);
    }
  }
  pushLayoutBasis(patch, setClauses, params);

  if (setClauses.length === 0) {
    return getProjectContext(db, id, who);
  }

  setClauses.push("updated_at = datetime('now')");
  const write = orgScope('project_contexts', who, 'write');
  params.push(id, ...write.orgParams);

  const result = await db
    .prepare(
      `UPDATE project_contexts SET ${setClauses.join(', ')} WHERE id = ? AND ${write.orgSql}`,
    )
    .bind(...params)
    .run();
  if ((result.meta?.changes ?? 0) === 0) return null;
  return getProjectContext(db, id, who);
}

/** Delete a ProjectContext (hard delete). Returns true if deleted. A bare user id is the creator rule. */
export async function deleteProjectContext(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
): Promise<boolean> {
  const write = orgScope('project_contexts', who, 'write');
  const result = await db
    .prepare(`DELETE FROM project_contexts WHERE id = ? AND ${write.orgSql}`)
    .bind(id, ...write.orgParams)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Archive / Restore
// ---------------------------------------------------------------------------

/** Set archivedAt to current timestamp. A bare user id is the creator rule. */
export async function archiveProjectContext(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
): Promise<boolean> {
  const write = orgScope('project_contexts', who, 'write');
  const result = await db
    .prepare(
      `UPDATE project_contexts SET archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND ${write.orgSql} AND archived_at IS NULL`,
    )
    .bind(id, ...write.orgParams)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Clear archivedAt. A bare user id is the creator rule. */
export async function restoreProjectContext(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
): Promise<boolean> {
  const write = orgScope('project_contexts', who, 'write');
  const result = await db
    .prepare(
      `UPDATE project_contexts SET archived_at = NULL, updated_at = datetime('now') WHERE id = ? AND ${write.orgSql} AND archived_at IS NOT NULL`,
    )
    .bind(id, ...write.orgParams)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Re-export granular update helpers
// ---------------------------------------------------------------------------

export {
  updateStage,
  updateIeee485Result,
  updateH2VentResult,
  updateSelectedBattery,
  updateRiskAssessment,
  updateRfqStatus,
  updateRoomDimensions,
  updateLayoutResults,
} from './granular-updates';
