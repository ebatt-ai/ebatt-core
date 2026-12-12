/**
 * D1 CRUD for the datasheet_extractions table (EBATT-038).
 * Uses SELECT-then-INSERT for STRICT table compatibility.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { DatasheetExtractionRow } from "@ebatt/types";
import type { ExtractionStatus } from "./extraction-schemas";

/** Input for creating a new extraction record. */
export interface CreateExtractionInput {
  manufacturer_id: number;
  r2_key: string;
  filename: string;
  file_size_bytes: number;
  extraction_model: string;
}

/** Create a new extraction record in 'pending' status. Returns the new row ID. */
export async function createExtraction(
  db: D1Database,
  input: CreateExtractionInput,
): Promise<number> {
  const result = await db
    .prepare(
      `INSERT INTO datasheet_extractions
        (manufacturer_id, r2_key, filename, file_size_bytes, extraction_model, status)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
    )
    .bind(
      input.manufacturer_id,
      input.r2_key,
      input.filename,
      input.file_size_bytes,
      input.extraction_model,
    )
    .run();

  if (!result.meta?.last_row_id) {
    throw new Error("Failed to create extraction record");
  }
  return result.meta.last_row_id as number;
}

/** Get a single extraction by ID. Returns null if not found. */
export async function getExtractionById(
  db: D1Database,
  id: number,
): Promise<DatasheetExtractionRow | null> {
  const row = await db
    .prepare("SELECT * FROM datasheet_extractions WHERE id = ?")
    .bind(id)
    .first<DatasheetExtractionRow>();
  return row ?? null;
}

/** List extractions with optional status and manufacturer filters. */
export async function listExtractions(
  db: D1Database,
  opts: {
    status?: ExtractionStatus;
    manufacturer_id?: number;
    page?: number;
    limit?: number;
  } = {},
): Promise<{ rows: DatasheetExtractionRow[]; total: number }> {
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 20;
  const offset = (page - 1) * limit;

  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (opts.status) {
    conditions.push("status = ?");
    params.push(opts.status);
  }
  if (opts.manufacturer_id) {
    conditions.push("manufacturer_id = ?");
    params.push(opts.manufacturer_id);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countResult = await db
    .prepare(`SELECT COUNT(*) as count FROM datasheet_extractions ${where}`)
    .bind(...params)
    .first<{ count: number }>();
  const total = countResult?.count ?? 0;

  const rows = await db
    .prepare(
      `SELECT * FROM datasheet_extractions ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<DatasheetExtractionRow>();

  return { rows: rows.results ?? [], total };
}

/** Update extraction status and optionally set extracted data or error. */
export async function updateExtractionStatus(
  db: D1Database,
  id: number,
  update: {
    status: ExtractionStatus;
    extracted_data_json?: string;
    extraction_confidence?: number;
    batteries_extracted?: number;
    discharge_rates_extracted?: number;
    error_message?: string;
    reviewed_by?: string;
    reviewed_at?: number;
    page_count?: number;
  },
): Promise<void> {
  const sets: string[] = ["status = ?", "updated_at = unixepoch()"];
  const params: (string | number | null)[] = [update.status];

  if (update.extracted_data_json !== undefined) {
    sets.push("extracted_data_json = ?");
    params.push(update.extracted_data_json);
  }
  if (update.extraction_confidence !== undefined) {
    sets.push("extraction_confidence = ?");
    params.push(update.extraction_confidence);
  }
  if (update.batteries_extracted !== undefined) {
    sets.push("batteries_extracted = ?");
    params.push(update.batteries_extracted);
  }
  if (update.discharge_rates_extracted !== undefined) {
    sets.push("discharge_rates_extracted = ?");
    params.push(update.discharge_rates_extracted);
  }
  if (update.error_message !== undefined) {
    sets.push("error_message = ?");
    params.push(update.error_message);
  }
  if (update.reviewed_by !== undefined) {
    sets.push("reviewed_by = ?");
    params.push(update.reviewed_by);
  }
  if (update.reviewed_at !== undefined) {
    sets.push("reviewed_at = ?");
    params.push(update.reviewed_at);
  }
  if (update.page_count !== undefined) {
    sets.push("page_count = ?");
    params.push(update.page_count);
  }

  await db
    .prepare(`UPDATE datasheet_extractions SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params, id)
    .run();
}
