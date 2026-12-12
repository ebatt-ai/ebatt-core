/**
 * MT_DV_S1 (EBATT-703): probe-owned copies of seeded dc_systems rows whose price is current, so a
 * leg that needs a priced pick passes under the conditional OD-15 rule (priced: fresh vintage or no
 * competitor) and the unconditional OD-37 rule (priced: not aged) alike. Local preview D1 only
 * (runSqlite); never touches a seeded row.
 */
import { runSqlite } from "./local-d1-sqlite";

export interface FreshCloneSpec {
  /** Probe-owned id; must be in 703100–703199 and must not collide with a seeded id (10775–12957). */
  id: number;
  /** Seeded row whose columns are copied (dims, origin, currency, publisher). */
  templateId: number;
  /** Probe constant, in the template's currency_type. */
  totalPrice: number;
  /** Optional override of the template's `battery_enclosure_depth_mm`, so a clone can be the least
   *  footprint over every feasible row (EBATT-709 DV-1) and still be `smallest` after Sprint 6. */
  batteryEnclosureDepthMm?: number;
}

/** The clone block every probe shares; insertFreshClones clears it before inserting (A3.1). */
const CLONE_ID_MIN = 703100;
const CLONE_ID_MAX = 703199;

/** Columns the clone sets from the spec instead of copying from its template. `system_code` is
 *  NULL: since migration 0104 a custodian template carries EBATT-DCSC-<id>, which a copy at the
 *  same version would collide with under idx_dc_systems_publisher_code_version. */
const OVERRIDDEN_COLUMNS = ["id", "data_vintage", "total_price", "price_minor", "system_code"];

/** The current UTC year: fresh until 1 Jan of year + 3 (isPriceAged), so the fixture never ages out. */
export function currentVintage(now: Date = new Date()): string {
  return String(now.getUTCFullYear());
}

/** Throws unless the clone is wholly inside the probe-owned block and names a real template. */
function validateSpec(spec: FreshCloneSpec): void {
  if (!Number.isInteger(spec.id) || spec.id < CLONE_ID_MIN || spec.id > CLONE_ID_MAX) {
    throw new Error(
      `fresh clone id ${spec.id} is outside the probe-owned range ${CLONE_ID_MIN}-${CLONE_ID_MAX}`,
    );
  }
  if (!Number.isInteger(spec.templateId) || spec.templateId === spec.id) {
    throw new Error(`fresh clone ${spec.id} has an invalid template id ${spec.templateId}`);
  }
  if (!Number.isFinite(spec.totalPrice) || spec.totalPrice <= 0) {
    throw new Error(`fresh clone ${spec.id} needs a positive totalPrice, got ${spec.totalPrice}`);
  }
  if (
    spec.batteryEnclosureDepthMm !== undefined &&
    (!Number.isInteger(spec.batteryEnclosureDepthMm) || spec.batteryEnclosureDepthMm <= 0)
  ) {
    throw new Error(
      `fresh clone ${spec.id} needs a positive integer batteryEnclosureDepthMm, got ${spec.batteryEnclosureDepthMm}`,
    );
  }
}

/** Pure SQL text, exported so the unit test can pin it without a D1 file (A3.4). */
export function buildCloneInsertSql(
  columns: readonly string[],
  spec: FreshCloneSpec,
  vintage: string,
): string {
  validateSpec(spec);
  const columnList = columns.map((column) => `"${column}"`).join(", ");
  const selectList = columns
    .map((column) => {
      switch (column) {
        case "id":
          return String(spec.id);
        case "data_vintage":
          return `'${vintage}'`;
        case "total_price":
          return String(spec.totalPrice);
        case "price_minor":
          return String(Math.round(spec.totalPrice * 100));
        case "system_code":
          return "NULL";
        case "battery_enclosure_depth_mm":
          return spec.batteryEnclosureDepthMm === undefined ? `"${column}"` : String(spec.batteryEnclosureDepthMm);
        default:
          return `"${column}"`;
      }
    })
    .join(", ");
  return (
    `INSERT INTO dc_systems (${columnList}) ` +
    `SELECT ${selectList} FROM dc_systems WHERE id = ${spec.templateId}`
  );
}

/** Delete-then-insert each clone; throws naming the template when a clone was not written. */
export function insertFreshClones(specs: readonly FreshCloneSpec[]): void {
  if (specs.length === 0) return;
  const columns = runSqlite("PRAGMA table_info(dc_systems)").map((r) => String(r.name));
  for (const column of OVERRIDDEN_COLUMNS) {
    if (!columns.includes(column)) {
      throw new Error(`dc_systems has no ${column} column — migrate local D1 first`);
    }
  }
  if (specs.some((s) => s.batteryEnclosureDepthMm !== undefined) && !columns.includes("battery_enclosure_depth_mm")) {
    throw new Error("dc_systems has no battery_enclosure_depth_mm column — migrate local D1 first");
  }
  const vintage = currentVintage();
  // A3.1: clear the block first — a leg killed by `timeout` skips its `finally`.
  const statements = [
    `DELETE FROM dc_systems WHERE id BETWEEN ${CLONE_ID_MIN} AND ${CLONE_ID_MAX}`,
    ...specs.map((spec) => buildCloneInsertSql(columns, spec, vintage)),
  ];
  runSqlite(statements.join(";\n"));
  for (const spec of specs) {
    const written = runSqlite(`SELECT id FROM dc_systems WHERE id = ${spec.id}`);
    if (written.length !== 1) {
      throw new Error(
        `fresh clone ${spec.id} was not written — template ${spec.templateId} is missing (migrate and seed local D1)`,
      );
    }
  }
}

/** Remove the clones; call from `finally`. Deletes only the ids it was given. */
export function removeFreshClones(ids: readonly number[]): void {
  if (ids.length === 0) return;
  runSqlite(`DELETE FROM dc_systems WHERE id IN (${ids.map((id) => String(id)).join(", ")})`);
}

/** Insert, run `fn`, remove in `finally` (A3.3). */
export async function withFreshClones<T>(
  specs: readonly FreshCloneSpec[],
  fn: () => Promise<T>,
): Promise<T> {
  insertFreshClones(specs);
  try {
    return await fn();
  } finally {
    removeFreshClones(specs.map((spec) => spec.id));
  }
}
