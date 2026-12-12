/**
 * power_components D1 queries (EBATT-570 Sprint 3 reads; Sprint 6 adds the
 * admin write side, spec §4.4b). Every read JOINs
 * manufacturers and maps through rowToComponentInput; unmappable rows are
 * dropped and logged, never thrown. Visibility = components/visibility.ts: the
 * tenant's catalog_scope (owner view) or that plus the site owner's overlay (site view, EBATT-688).
 * The default `tenant_plus_global` is the pre-PW clause, verbatim.
 * EBATT-580 Sprint 3 adds the CSV-import write path (resolveManufacturerId, upsertComponent; spec D2).
 * power_components writes refresh the product registry (EBATT-687); a write that matches no row
 * (meta.changes 0) issues no registry statement.
 */
import { DEFAULT_CATALOG_SCOPE, DEFAULT_TENANT_ID, type CatalogScope } from "@/lib/api/tenant";
import { syncProductFromSource } from "@/lib/products/registry-writer";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ComponentCreate } from "./schemas";
import { componentVisibility, type ComponentView } from "./visibility";
import {
  COMPONENT_RATING_COLUMNS, POWER_COMPONENT_COLUMNS, rowToComponentInput,
  type ComponentReviewStatus, type ComponentType, type PowerComponentInput, type PowerComponentRow,
} from "./types";

const SELECT_FROM =
  "SELECT pc.*, m.name AS manufacturer_name FROM power_components pc " +
  "JOIN manufacturers m ON m.id = pc.manufacturer_id";

function selectVisible(
  tenantId: string,
  scope: CatalogScope,
  view: ComponentView,
): { sql: string; binds: string[] } {
  const { where, binds } = componentVisibility(tenantId, scope, view);
  return { sql: `${SELECT_FROM} WHERE ${where}`, binds };
}

/** D1 caps bound parameters at 100 (dc-systems/queries.ts L44); the site view binds at most 5 besides the ids (components/visibility.ts). */
export const MAX_IDS_PER_LOOKUP = 90;

/** GET-route filter: sector is always bound; "all" skips the review_status clause. */
export interface ComponentListFilter {
  type?: ComponentType;
  sector: string;
  reviewStatus: ComponentReviewStatus | "all";
  series?: string;
}

function mapRows(rows: PowerComponentRow[]): PowerComponentInput[] {
  const mapped: PowerComponentInput[] = [];
  for (const row of rows) {
    const component = rowToComponentInput(row);
    if (component) mapped.push(component);
    else console.warn(JSON.stringify({ event: "power_component_unmappable", id: row.id }));
  }
  return mapped;
}

/**
 * Visible rows under `scope` (default: global + caller tenant) for the GET route,
 * filtered and ordered by type then id.
 * @param scope catalogue read scope; write paths keep the default superset (SPEC §2.6).
 * @param view "owner" = scope rule only; "site" also applies the site owner's overlay (EBATT-688).
 */
export async function listComponents(
  db: D1Database,
  tenantId: string,
  filter: ComponentListFilter,
  scope: CatalogScope = DEFAULT_CATALOG_SCOPE,
  view: ComponentView = "owner",
): Promise<PowerComponentInput[]> {
  const visible = selectVisible(tenantId, scope, view);
  const clauses = ["pc.sector = ?"];
  const binds: string[] = [...visible.binds, filter.sector];
  if (filter.type) { clauses.push("pc.component_type = ?"); binds.push(filter.type); }
  if (filter.reviewStatus !== "all") { clauses.push("pc.review_status = ?"); binds.push(filter.reviewStatus); }
  if (filter.series) { clauses.push("pc.series = ?"); binds.push(filter.series); }
  const { results } = await db
    .prepare(`${visible.sql} AND ${clauses.join(" AND ")} ORDER BY pc.component_type, pc.id`)
    .bind(...binds)
    .all<PowerComponentRow>();
  return mapRows(results ?? []);
}

/**
 * BOM/engine lookup (DSC-P4/P6 consumers). Visible rows under `scope` (default: global + caller tenant).
 * @param scope catalogue read scope; write paths keep the default superset (SPEC §2.6).
 * @param view "owner" = scope rule only; "site" also applies the site owner's overlay (EBATT-688).
 */
export async function getComponentsByIds(
  db: D1Database,
  tenantId: string,
  ids: readonly string[],
  scope: CatalogScope = DEFAULT_CATALOG_SCOPE,
  view: ComponentView = "owner",
): Promise<PowerComponentInput[]> {
  if (ids.length === 0) return [];
  if (ids.length > MAX_IDS_PER_LOOKUP) {
    throw new RangeError(`getComponentsByIds: ${ids.length} ids exceeds ${MAX_IDS_PER_LOOKUP}`);
  }
  const visible = selectVisible(tenantId, scope, view);
  const { results } = await db
    .prepare(`${visible.sql} AND pc.id IN (${ids.map(() => "?").join(", ")}) ORDER BY pc.id`)
    .bind(...visible.binds, ...ids)
    .all<PowerComponentRow>();
  return mapRows(results ?? []);
}

/**
 * Visible rows under `scope` (default: global + caller tenant).
 * Returns null when the row is not visible or is unmappable.
 * @param scope catalogue read scope; write paths keep the default superset (SPEC §2.6).
 */
export async function getComponentById(
  db: D1Database,
  tenantId: string,
  id: string,
  scope: CatalogScope = DEFAULT_CATALOG_SCOPE,
): Promise<PowerComponentInput | null> {
  const visible = selectVisible(tenantId, scope, "owner");
  const row = await db.prepare(`${visible.sql} AND pc.id = ?`).bind(...visible.binds, id).first<PowerComponentRow>();
  return row ? (mapRows([row])[0] ?? null) : null;
}

/** Spec D5: global rows are edited only by the default tenant's admins;
 *  tenant rows only by that tenant's admins. */
export function canWriteComponent(rowTenantId: string | null, callerTenantId: string): boolean {
  return rowTenantId === null ? callerTenantId === DEFAULT_TENANT_ID : rowTenantId === callerTenantId;
}

/** OD-36 / DV-7 (EBATT-704); EBATT-711 makes the reviewer action reachable, so it no longer says otherwise. */
export const REVIEW_STATUS_READ_ONLY_MESSAGE =
  "review_status is read-only here: only the operator reviewer action, which records evidence, may raise a catalogue review status";

/** Admin-editable field (spec D6, narrowed by EBATT-704); description null = clear. */
export interface ComponentAdminPatch {
  description: string | null;
}

/** Spec D6: the admin-only description. Static SQL, value bound. Returns whether a row changed. */
export async function updateComponentAdminFields(
  db: D1Database,
  id: string,
  patch: ComponentAdminPatch,
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE power_components SET description = ? WHERE id = ?")
    .bind(patch.description, id)
    .run();
  const changed = result.meta.changes > 0;
  if (changed) await syncProductFromSource(db, "power_components", id);
  return changed;
}

/** Table columns a writer sets: all but description (admin PATCH only), review_status and
 *  created_at (DDL default), then the 0084 ratings (EBATT-625), appended because they sit outside
 *  the 0079 fence. No writer here sets review_status: it rises only through the operator reviewer
 *  action (OD-36, DV-7; EBATT-711), and since migration 0102 an import that changes an attested
 *  value returns a reviewed row to 'unreviewed' through the lapse trigger. A new row still takes
 *  the 0079 DDL default, and an existing row keeps its own status. */
export const WRITE_COLUMNS = [
  ...POWER_COMPONENT_COLUMNS.filter((c) => c !== "description" && c !== "review_status" && c !== "created_at"),
  ...COMPONENT_RATING_COLUMNS,
];
/** Columns an update may change: tenant_id is the scope guard, id the key. */
export const UPDATE_COLUMNS = WRITE_COLUMNS.filter((c) => c !== "id" && c !== "tenant_id");

export type ComponentUpsertOutcome = "created" | "updated" | "id_taken";

/** Zod output → D1 bind: booleans as 0/1, series arrays as JSON text (the 0080 generator's encoding). */
function bindValue(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (Array.isArray(v)) return JSON.stringify(v);
  return v as string | number;
}

/** Manufacturer name → id. A new name is created with vendor_type 'dc_system' (plan A6);
 *  an existing row keeps its vendor_type (INSERT OR IGNORE, the 0080 precedent). */
export async function resolveManufacturerId(db: D1Database, name: string): Promise<number> {
  const find = (): Promise<{ id: number } | null> =>
    db.prepare("SELECT id FROM manufacturers WHERE name = ?").bind(name).first<{ id: number }>();
  const found = await find();
  if (found) return found.id;
  await db.prepare("INSERT OR IGNORE INTO manufacturers (name, vendor_type) VALUES (?, 'dc_system')").bind(name).run();
  const created = await find();
  if (!created) throw new Error(`manufacturer "${name}" could not be resolved`);
  return created.id;
}

/**
 * Create, or replace the data columns of, one validated row (spec D2). An id held
 * by a row of another tenant scope is never touched ("id_taken"). The lookup is
 * unscoped on purpose: id is the global primary key. The caller checks
 * canWriteComponent(c.tenant_id, caller) first; equal tenant_id then implies
 * the caller may write the stored row too. The UPDATE re-checks tenant_id, so
 * a race returns "id_taken" (0 changes), never a cross-scope write.
 */
export async function upsertComponent(db: D1Database, c: ComponentCreate): Promise<ComponentUpsertOutcome> {
  const existing = await db
    .prepare("SELECT tenant_id FROM power_components WHERE id = ?")
    .bind(c.id)
    .first<{ tenant_id: string | null }>();
  if (existing && existing.tenant_id !== c.tenant_id) return "id_taken";
  const manufacturerId = await resolveManufacturerId(db, c.manufacturer);
  const view: Record<string, unknown> = c;
  const value = (col: string): string | number | null =>
    (col === "manufacturer_id" ? manufacturerId : bindValue(view[col]));
  if (existing) {
    // `IS`, not `=`: SQLite's `NULL = NULL` is not true, so a global row would never match.
    const sets = UPDATE_COLUMNS.map((col) => `${col} = ?`).join(", ");
    const result = await db
      .prepare(`UPDATE power_components SET ${sets} WHERE id = ? AND tenant_id IS ?`)
      .bind(...UPDATE_COLUMNS.map(value), c.id, c.tenant_id)
      .run();
    if (result.meta.changes === 0) return "id_taken";
    await syncProductFromSource(db, "power_components", c.id);
    return "updated";
  }
  const placeholders = WRITE_COLUMNS.map(() => "?").join(", ");
  await db
    .prepare(`INSERT INTO power_components (${WRITE_COLUMNS.join(", ")}, description) VALUES (${placeholders}, ?)`)
    .bind(...WRITE_COLUMNS.map(value), c.description)
    .run();
  await syncProductFromSource(db, "power_components", c.id);
  return "created";
}
