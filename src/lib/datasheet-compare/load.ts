/**
 * EBATT-718 Sprint 2, SPEC §4.4: the comparison's D1 reads only; the comparison writes nothing.
 * Table and column names reach SQL only from descriptor literals; every request value is bound.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { DatasheetExtractionRow } from "@ebatt/types";
import { attestedColumnNames } from "@/lib/catalogue-review/descriptors";
import { attestedValues } from "@/lib/catalogue-review/history";
import { getExtractionById } from "@/lib/import-export/extraction-queries";
import { extractedDatasheetSchema, type ExtractedDatasheet } from "@/lib/import-export/extraction-schemas";
import type { StoredBattery } from "./types";

type Row = Record<string, unknown>;

/** A SQLite text value as a string, or null. */
function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/**
 * The stored side. No visibility filter: the operator reviews every battery, as the queue does
 * (`queue.ts:121-129`). The 15 descriptor columns are selected unaliased so `attestedValues` finds
 * them under their own names; only the id, name and brand are aliased.
 */
export async function loadStoredBattery(db: D1Database, id: number): Promise<StoredBattery | null> {
  const columns = attestedColumnNames("batteries").map((column) => `b.${column}`).join(", ");
  const row = await db
    .prepare(
      `SELECT b.id AS compare_id, b.model_name AS compare_name, m.name AS compare_manufacturer, ${columns}
         FROM batteries b LEFT JOIN manufacturers m ON m.id = b.manufacturer_id
        WHERE b.id = ?1`,
    )
    .bind(id)
    .first<Row>();
  if (row === null) return null;
  const table = await db
    .prepare(`SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id = ?1 ORDER BY end_voltage_vpc, duration_minutes`)
    .bind(id)
    .all<Row>();
  return {
    id: String(row.compare_id),
    name: String(row.compare_name),
    manufacturerName: text(row.compare_manufacturer),
    attested: attestedValues("batteries", row),
    dischargeRates: (table.results ?? []).map((rate) => ({
      endVoltageVpc: Number(rate.end_voltage_vpc),
      durationMinutes: Number(rate.duration_minutes),
      amps: Number(rate.amps),
    })),
  };
}

export type LoadedReading =
  | { kind: "ok"; row: DatasheetExtractionRow; datasheet: ExtractedDatasheet }
  | { kind: "not_found" }
  /** `extracted_data_json IS NULL` (pending, extracting, failed). */
  | { kind: "no_reading"; status: string }
  /** Not JSON, or fails `extractedDatasheetSchema`. */
  | { kind: "unreadable"; reason: string };

/**
 * The machine-read side. A reading in any status that has data can be compared (`review`,
 * `approved`, `rejected`); its status is returned so the panel shows it. Stored-data problems never
 * throw — only a genuine D1 failure does.
 */
export async function loadReading(db: D1Database, id: number): Promise<LoadedReading> {
  const row = await getExtractionById(db, id);
  if (row === null) return { kind: "not_found" };
  if (row.extracted_data_json === null || row.extracted_data_json === undefined) return { kind: "no_reading", status: row.status };
  let stored: unknown;
  try {
    stored = JSON.parse(row.extracted_data_json);
  } catch (error) {
    return { kind: "unreadable", reason: error instanceof Error ? error.message : String(error) };
  }
  const parsed = extractedDatasheetSchema.safeParse(stored);
  if (!parsed.success) {
    const reason = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    return { kind: "unreadable", reason };
  }
  return { kind: "ok", row, datasheet: parsed.data };
}
