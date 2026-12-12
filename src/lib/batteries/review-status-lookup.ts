/**
 * EBATT-719 Sprint 1 (amendment A1): a battery's review status read at render time.
 *
 * Reads only — the status is never stored on a project. The battery predicate is
 * the ADR-026 visibility clause, the same one `getBatteryById` uses, deliberately
 * without a `deactivated_at` filter: a project keeps naming a battery after its
 * deactivation, and so does the card it prints (EBATT-319 §2).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  batteryVisibilityForTenantId,
  visibleBatteryClause,
  type BatteryVisibility,
  type BatteryVisibilityEnv,
} from "./visibility";
import { catalogueBatteryId, parseReviewStatus, type BatteryReviewState } from "./review-caveat";

/** One visible battery's stored status; 'unavailable' when the row is not visible or the value is unknown. */
export async function getBatteryReviewStatus(
  db: D1Database,
  visibility: BatteryVisibility,
  batteryId: number,
): Promise<BatteryReviewState> {
  const scope = visibleBatteryClause(visibility);
  const row = await db
    .prepare(`SELECT b.review_status FROM batteries b WHERE ${scope.where} AND b.id = ?`)
    .bind(...scope.binds, batteryId)
    .first<{ review_status: string }>();
  return parseReviewStatus(row?.review_status) ?? "unavailable";
}

/** The status of the catalogue battery a project selected, read now under the project's own tenant.
 *  null when the project names no catalogue battery (nothing is read at all). The CALLER has already
 *  authorised the project; this resolves the tenant and reads the battery by id. A failed read is
 *  'unavailable', logged. */
export async function getSelectedBatteryReviewStatus(
  env: BatteryVisibilityEnv,
  tenantId: string,
  batteryId: unknown,
): Promise<BatteryReviewState | null> {
  const id = catalogueBatteryId(batteryId);
  if (id === null) return null;
  try {
    const visibility = await batteryVisibilityForTenantId(tenantId, env);
    return await getBatteryReviewStatus(env.DB, visibility, id);
  } catch (error) {
    console.error(
      JSON.stringify({ event: "battery_review_status_read_failed", tenantId, batteryId: id, error: String(error) }),
    );
    return "unavailable";
  }
}

/** `batteryId` of a stored selected_battery_json; null for NULL, malformed JSON, JSON `null`, an
 *  array/scalar payload or an absent key (A1). Consumed by the Sprint 6 routes. */
export function storedBatteryId(json: string | null): unknown {
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return (parsed as { batteryId?: unknown }).batteryId ?? null;
  } catch (error) {
    console.warn(JSON.stringify({ event: "selected_battery_json_unparseable", error: String(error) }));
    return null;
  }
}
