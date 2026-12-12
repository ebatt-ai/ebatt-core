/**
 * Operator-custodian read + CSV export (EBATT-717 Sprint 2, spec §4/§5 D3): only the live rows
 * (`publisher_org_id = OPERATOR_ORG_ID`, a code, `published`) in id order. Plain D1 plumbing,
 * no `server-only` (the publisher-queries.ts precedent).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import type { PublisherState } from "./publisher-diff";
import type { DcSystemRow } from "./types";

/** Export column order (27 columns). `id` and `version` are provenance only: the import ignores
 *  both and matches on system_code. The three OD-39 basis columns (EBATT-725, migration 0105) sit
 *  after origin_lat_lng and are empty until a row states them; `last_review_id` is an internal
 *  pointer and is never exported. */
export const CUSTODIAN_EXPORT_HEADERS: readonly (keyof DcSystemRow)[] = [
  "id", "system_code", "version", "battery_voltage", "charger_amps", "battery_capacity_amp_hours",
  "charger_enclosure_height_mm", "charger_enclosure_width_mm", "charger_enclosure_depth_mm",
  "charger_enclosure_description", "battery_enclosure_height_mm", "battery_enclosure_width_mm",
  "battery_enclosure_depth_mm", "battery_enclosure_description", "charger_input_supply",
  "charger_input_mcb_poles_count", "charger_input_mcb_poles_rating", "vendor_description",
  "country_of_origin", "total_price", "currency_type", "origin_lat_lng",
  "capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c", "review_status", "data_vintage",
];

const LIVE_SQL =
  "SELECT * FROM dc_systems WHERE publisher_org_id = ? AND system_code IS NOT NULL AND status = 'published' ORDER BY id";
const VERSIONS_SQL =
  "SELECT system_code, MAX(version) AS max_version FROM dc_systems " +
  "WHERE publisher_org_id = ? AND system_code IS NOT NULL GROUP BY system_code";

/** The live custodian rows (D3) and the highest version per code, in one consistent read. */
export async function loadCustodianState(db: D1Database): Promise<PublisherState> {
  const [live, versions] = await db.batch([
    db.prepare(LIVE_SQL).bind(OPERATOR_ORG_ID),
    db.prepare(VERSIONS_SQL).bind(OPERATOR_ORG_ID),
  ]);
  const maxRows = (versions?.results as { system_code: string; max_version: number }[] | undefined) ?? [];
  return {
    live: (live?.results as DcSystemRow[] | undefined) ?? [],
    maxVersionByCode: new Map(maxRows.map((row) => [row.system_code, Number(row.max_version)])),
    hasPublication: true, // the custodian publishes directly; the diff does not read this
  };
}

/**
 * RFC-4180 field escaping: quote-wrap when the stringified value contains a comma, double-quote,
 * or newline, doubling `"` → `""`. null/undefined → "". Module-private mirror of the cabinets one
 * (src/lib/cabinets/import-export.ts:98-105, the stated precedent).
 */
function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Serialise live custodian rows in CUSTODIAN_EXPORT_HEADERS order: header line plus one line per row. */
export function custodianRowsToCsv(rows: readonly DcSystemRow[]): string {
  const headerLine = CUSTODIAN_EXPORT_HEADERS.join(",");
  const lines = rows.map((row) =>
    CUSTODIAN_EXPORT_HEADERS.map((header) => escapeCsvField(row[header])).join(","),
  );
  return [headerLine, ...lines].join("\n");
}
