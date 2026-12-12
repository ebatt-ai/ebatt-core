/**
 * EBATT-684: the D1 reads and the one write behind a persisted escalation — the published
 * dc_systems row at an exact version, and the project's origin pair (migration 0096).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { orgScope, type ProjectScopeInput } from "@/lib/data/project-scope";
import type { StudioSelection } from "./schemas";
import type { DcEscalatedSnapshot, DcStandardSystemOrigin } from "@/lib/dc-systems/escalation";

/** The row an escalation names: published at exactly `version`, active publisher. */
export interface EscalationRow {
  id: number;
  version: number;
  publisherOrgId: string;
  manufacturerId: number | null;
  chargerModel: string | null;
  batteryModel: string | null;
}

interface EscalationDbRow {
  id: number;
  version: number;
  publisher_org_id: string;
  manufacturer_id: number | null;
  charger_model: string | null;
  battery_model: string | null;
}

// Same organisations join as src/lib/quotes/standard-system.ts:13-15, plus the exact version.
const PUBLISHED_VERSION_SQL = `SELECT d.id, d.version, d.publisher_org_id, d.manufacturer_id,
       d.charger_model, d.battery_model
  FROM dc_systems d
  JOIN organisations o ON o.id = d.publisher_org_id AND o.status = 'active'
 WHERE d.id = ?1 AND d.version = ?2 AND d.status = 'published'`;

/** A DCSC save advances the project to the same stage (buildDcSystemPatch, dc-persistence.ts:97-105). */
const DC_SYSTEM_STAGE = 3;

export async function resolvePublishedDcSystemVersion(
  db: D1Database,
  id: number,
  version: number,
): Promise<EscalationRow | null> {
  const row = await db.prepare(PUBLISHED_VERSION_SQL).bind(id, version).first<EscalationDbRow>();
  if (!row) return null;
  return {
    id: row.id,
    version: row.version,
    publisherOrgId: row.publisher_org_id,
    manufacturerId: row.manufacturer_id,
    chargerModel: row.charger_model,
    batteryModel: row.battery_model,
  };
}

/** Null unless both columns hold integers. hydrate() and readProjectDcOrigin share it. */
export function toDcOrigin(
  id: number | null | undefined,
  version: number | null | undefined,
): DcStandardSystemOrigin | null {
  if (typeof id !== "number" || typeof version !== "number") return null;
  if (!Number.isInteger(id) || !Number.isInteger(version)) return null;
  return { standardSystemId: id, version };
}

export interface DcEscalationWrite {
  snapshot: DcEscalatedSnapshot;
  origin: DcStandardSystemOrigin;
  /** The project's selection with designMode "dc", or null to leave studio_selection_json untouched. */
  studioSelection: StudioSelection | null;
}

/** One UPDATE: snapshot, origin pair, stage = MAX(stage, 3), studio_selection_json = COALESCE(?, itself).
 *  Write-scoped exactly as patchProjectContext (queries.ts:176-184). False when no row matched. */
export async function writeDcEscalation(
  db: D1Database,
  projectId: string,
  who: ProjectScopeInput,
  write: DcEscalationWrite,
): Promise<boolean> {
  const scope = orgScope("project_contexts", who, "write");
  const result = await db
    .prepare(
      `UPDATE project_contexts
          SET dc_system_result_json = ?, dc_origin_standard_system_id = ?,
              dc_origin_standard_system_version = ?, stage = MAX(stage, ?),
              studio_selection_json = COALESCE(?, studio_selection_json),
              updated_at = datetime('now')
        WHERE id = ? AND ${scope.orgSql}`,
    )
    .bind(
      JSON.stringify(write.snapshot),
      write.origin.standardSystemId,
      write.origin.version,
      DC_SYSTEM_STAGE,
      write.studioSelection === null ? null : JSON.stringify(write.studioSelection),
      projectId,
      ...scope.orgParams,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** The project's origin pair under the caller's read scope, or null. Errors propagate. */
export async function readProjectDcOrigin(
  db: D1Database,
  projectId: string,
  who: ProjectScopeInput,
): Promise<DcStandardSystemOrigin | null> {
  const read = orgScope("project_contexts", who);
  const row = await db
    .prepare(
      `SELECT dc_origin_standard_system_id, dc_origin_standard_system_version
         FROM project_contexts
        WHERE id = ? AND ${read.orgSql}`,
    )
    .bind(projectId, ...read.orgParams)
    .first<{ dc_origin_standard_system_id: number | null; dc_origin_standard_system_version: number | null }>();
  if (!row) return null;
  return toDcOrigin(row.dc_origin_standard_system_id, row.dc_origin_standard_system_version);
}
