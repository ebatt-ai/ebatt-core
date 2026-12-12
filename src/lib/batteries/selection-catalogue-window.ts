/**
 * EBATT-804 — catalogue window read for the battery selection engine.
 * Extracted verbatim from `selection-engine.ts` (EBATT-BUGFIX-1194) so the
 * engine file stays under its size budget while the conversion lands.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryChemistry, BatteryRow } from "./schemas";
import { getBatteries } from "./queries";
import type { BatteryVisibility } from "./visibility";

/** getBatteries page size used by selectBatteries (EBATT-BUGFIX-1194). */
const SELECTION_CATALOGUE_PAGE_SIZE = 100;
/** Hard ceiling on catalogue pages read per selection: 20 x 100 = 2,000 rows. */
export const MAX_SELECTION_CATALOGUE_PAGES = 20;

/**
 * Every catalogue row in the capacity window, read page by page in (capacity, id) order.
 * Stops at the last page, on a short page, or at MAX_SELECTION_CATALOGUE_PAGES. Reaching the
 * ceiling is logged as `selection_catalogue_truncated`, never silent (EBATT-BUGFIX-1194).
 * Incompatible voltages are NOT filtered here: EBATT-509's voltage exclusions need them.
 */
export async function fetchCatalogueWindow(
  db: D1Database,
  visibility: BatteryVisibility,
  chemistry: BatteryChemistry,
  minCapacity: number,
  maxCapacity: number,
): Promise<BatteryRow[]> {
  const rows: BatteryRow[] = [];
  for (let page = 1; page <= MAX_SELECTION_CATALOGUE_PAGES; page++) {
    const { batteries, pagination } = await getBatteries(db, visibility, {
      chemistry,
      min_capacity: minCapacity,
      max_capacity: maxCapacity,
      page,
      limit: SELECTION_CATALOGUE_PAGE_SIZE,
      sort: "nominal_capacity_ah",
      order: "asc",
    });
    rows.push(...batteries);
    if (batteries.length < SELECTION_CATALOGUE_PAGE_SIZE || page >= pagination.total_pages) {
      return rows;
    }
  }
  console.warn(JSON.stringify({
    event: "selection_catalogue_truncated",
    tenantId: visibility.tenantId,
    scope: visibility.scope,
    chemistry,
    minCapacity,
    maxCapacity,
    rowsRead: rows.length,
    maxPages: MAX_SELECTION_CATALOGUE_PAGES,
  }));
  return rows;
}
