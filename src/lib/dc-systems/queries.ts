/**
 * dc_systems D1 queries (EBATT-304 Sprint 3, spec §4.4): the SQL prefilter and
 * count, plus the INSERT plumbing shared with the writers (EBATT-671). Client-
 * safe plain data plumbing, no `server-only` (cabinets/queries.ts precedent,
 * spec §2.5).
 * EBATT-670 Sprint 2: published-only, publisher-joined prefilter.
 * EBATT-671 Sprint 3: INSERT_COLS / INSERT_FIELD_ORDER / toBindValues are
 * shared with publisher-queries.ts.
 * EBATT-717 Sprint 5: the custodian full-table replace is retired (ADR-054
 * rules 2-3 as amended). The custodian import is a diff keyed on system_code:
 * an unchanged row is left alone, a changed row becomes a new published
 * version and the old one is superseded, an absent row is withdrawn. No writer
 * removes a dc_systems row, so an id once issued always names the same system.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcRatingBasisColumns, DcSystemBaseRow, DcSystemCandidateRow } from "./types";

/** The 24 CSV INSERT columns: DcSystemBaseRow (the 0063 columns) minus id
 *  (imports let SQLite assign) and created_at (SQLite DEFAULT), plus OD-39's
 *  basis (migration 0105). The custodian CSV row is this shape plus its
 *  `system_code`, which the diff keys on (EBATT-717). The 0090 columns are not
 *  part of the CSV contract. */
export type DcSystemInsertRow = Omit<DcSystemBaseRow, "id" | "created_at"> &
  Partial<DcRatingBasisColumns>;

export const INSERT_COLS =
  "battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c";

/** Bind order = INSERT_COLS order, stated explicitly — object key order is
 *  never relied on. */
export const INSERT_FIELD_ORDER: readonly (keyof DcSystemInsertRow)[] = [
  "battery_voltage", "charger_amps", "battery_capacity_amp_hours",
  "charger_enclosure_height_mm", "charger_enclosure_width_mm",
  "charger_enclosure_depth_mm", "charger_enclosure_description",
  "battery_enclosure_height_mm", "battery_enclosure_width_mm",
  "battery_enclosure_depth_mm", "battery_enclosure_description",
  "charger_input_supply", "charger_input_mcb_poles_count",
  "charger_input_mcb_poles_rating", "vendor_description",
  "country_of_origin", "origin_lat_lng", "total_price", "currency_type",
  "review_status", "data_vintage",
  "capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c",
];

/** An absent basis key binds NULL (D1 refuses undefined). */
export function toBindValues(row: DcSystemInsertRow): (string | number | null)[] {
  return INSERT_FIELD_ORDER.map((key) => row[key] ?? null);
}

/** market_countries as a JSON array json_each can read: a malformed value is
 *  read as [] (lists no market) instead of aborting the whole query. */
const MARKET_JSON =
  "CASE WHEN json_valid(d.market_countries) THEN d.market_countries ELSE '[]' END";
/** True when the row explicitly lists the bound country (one `?`). */
const LISTS_COUNTRY = `EXISTS (SELECT 1 FROM json_each(${MARKET_JSON}) j WHERE j.value = ?)`;

/** SQL mirror of the engine's filterCandidateSystems predicate (engine.ts
 *  L104–114): voltage = , charger_amps >= , battery_capacity_amp_hours >= .
 *  Reads only published rows whose publisher org is active (ADR-054 rule 2,
 *  A7); the inner join means a row with no owner is never recommended, and the
 *  left join gives the brand name (NULL when unlinked). The engine re-applies
 *  the numeric predicate in memory — idempotent by design (spec §4.4); this
 *  query is a row-count reducer, not the correctness boundary.
 *  With a country, also keeps rows whose market_countries is NULL
 *  (unrestricted) or lists it (EBATT-678 Decision 1). */
export async function prefilterCandidateDcSystems(
  db: D1Database,
  requirement: {
    nominalBatteryVoltage: number;
    optimumChargerContinuousRatingA: number;
    optimumBatteryCapacityAh: number;
  },
  deliveryCountry?: string,
): Promise<DcSystemCandidateRow[]> {
  const base =
    "SELECT d.*, o.name AS publisher_name, m.name AS brand_name FROM dc_systems d " +
    "JOIN organisations o ON o.id = d.publisher_org_id " +
    "LEFT JOIN manufacturers m ON m.id = d.manufacturer_id " +
    "WHERE d.status = 'published' AND o.status = 'active' AND d.battery_voltage = ? " +
    "AND d.charger_amps >= ? AND d.battery_capacity_amp_hours >= ?";
  const sql =
    deliveryCountry === undefined
      ? base
      : `${base} AND (d.market_countries IS NULL OR ${LISTS_COUNTRY})`;
  const binds: (number | string)[] = [
    requirement.nominalBatteryVoltage,
    requirement.optimumChargerContinuousRatingA,
    requirement.optimumBatteryCapacityAh,
  ];
  if (deliveryCountry !== undefined) binds.push(deliveryCountry);
  const result = await db.prepare(sql).bind(...binds).all<DcSystemCandidateRow>();
  return (result.results as DcSystemCandidateRow[]) ?? [];
}

export async function countDcSystems(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS count FROM dc_systems")
    .first<{ count: number }>();
  return row?.count ?? 0;
}
