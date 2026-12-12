/**
 * EBATT-200: Granular ProjectContext update helpers.
 * Each function writes only its target column(s) + updated_at.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  ProjectContext,
  WorkflowStage,
} from './types';

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

/** Update the workflow stage. EBATT-545 (D5): stage statuses are derived on read, never written. */
export async function updateStage(
  db: D1Database,
  id: string,
  userId: string,
  stage: WorkflowStage,
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE project_contexts SET stage = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(stage, id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Calculation results
// ---------------------------------------------------------------------------

/** Update IEEE 485 calculation result. */
export async function updateIeee485Result(
  db: D1Database,
  id: string,
  userId: string,
  result: unknown,
): Promise<boolean> {
  const dbResult = await db
    .prepare(
      "UPDATE project_contexts SET ieee485_result_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(JSON.stringify(result), id, userId)
    .run();
  return (dbResult.meta?.changes ?? 0) > 0;
}

/** Update H2 venting result. */
export async function updateH2VentResult(
  db: D1Database,
  id: string,
  userId: string,
  result: unknown,
): Promise<boolean> {
  const dbResult = await db
    .prepare(
      "UPDATE project_contexts SET h2_vent_result_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(JSON.stringify(result), id, userId)
    .run();
  return (dbResult.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Battery selection
// ---------------------------------------------------------------------------

/** Update selected battery. */
export async function updateSelectedBattery(
  db: D1Database,
  id: string,
  userId: string,
  selectedBattery: ProjectContext['selectedBattery'],
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE project_contexts SET selected_battery_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(JSON.stringify(selectedBattery), id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Risk assessment
// ---------------------------------------------------------------------------

/** Update risk assessment result. */
export async function updateRiskAssessment(
  db: D1Database,
  id: string,
  userId: string,
  assessment: unknown,
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE project_contexts SET risk_assessment_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(JSON.stringify(assessment), id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// RFQ
// ---------------------------------------------------------------------------

/** Update RFQ status and optionally rfqId. */
export async function updateRfqStatus(
  db: D1Database,
  id: string,
  userId: string,
  rfqStatus: string | null,
  rfqId?: string | null,
): Promise<boolean> {
  if (rfqId !== undefined) {
    const result = await db
      .prepare(
        "UPDATE project_contexts SET rfq_status = ?, rfq_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
      )
      .bind(rfqStatus, rfqId, id, userId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }
  const result = await db
    .prepare(
      "UPDATE project_contexts SET rfq_status = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(rfqStatus, id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Spatial / Layout
// ---------------------------------------------------------------------------

/** Update room dimensions. */
export async function updateRoomDimensions(
  db: D1Database,
  id: string,
  userId: string,
  dimensions: ProjectContext['roomDimensions'],
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE project_contexts SET room_dimensions_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
    )
    .bind(JSON.stringify(dimensions), id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Update layout results (cabinet placements + clearance + h2 zones + artifacts). */
export async function updateLayoutResults(
  db: D1Database,
  id: string,
  userId: string,
  layout: {
    cabinetPlacements?: unknown[];
    clearanceValidation?: unknown;
    h2ZoneResult?: unknown;
    layoutArtifacts?: ProjectContext['layoutArtifacts'];
  },
): Promise<boolean> {
  const setClauses: string[] = [];
  const params: unknown[] = [];

  if (layout.cabinetPlacements !== undefined) {
    setClauses.push('cabinet_placements_json = ?');
    params.push(JSON.stringify(layout.cabinetPlacements));
  }
  if (layout.clearanceValidation !== undefined) {
    setClauses.push('clearance_validation_json = ?');
    params.push(JSON.stringify(layout.clearanceValidation));
  }
  if (layout.h2ZoneResult !== undefined) {
    setClauses.push('h2_zone_result_json = ?');
    params.push(JSON.stringify(layout.h2ZoneResult));
  }
  if (layout.layoutArtifacts !== undefined) {
    setClauses.push('layout_artifacts_json = ?');
    params.push(JSON.stringify(layout.layoutArtifacts));
  }

  if (setClauses.length === 0) return false;

  setClauses.push("updated_at = datetime('now')");
  params.push(id, userId);

  const result = await db
    .prepare(
      `UPDATE project_contexts SET ${setClauses.join(', ')} WHERE id = ? AND user_id = ?`,
    )
    .bind(...params)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}
