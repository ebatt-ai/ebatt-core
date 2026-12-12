/**
 * EBATT-718 Sprint 3 (mt-dv MT_DV_S11, DV-9), SPEC §4.6: the datasheet extraction's
 * create-run-save sequence and its per-user limit, moved from the upload route so the upload route
 * and the evidence prepare route run one extraction with one provider, one model and one counter.
 *
 * The model id is never spelled here: the row records the constant the extraction resolves through.
 * This module writes no `review_status` and no `catalogue_reviews`; it creates and updates one
 * `datasheet_extractions` row and nothing else.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { extractBatterySpecs, type ExtractionHints } from "@/lib/ai/tools/datasheet-tools";
import { UTILITY_MODEL } from "@/lib/ai/provider";
import type { ExtractedDatasheet } from "./extraction-schemas";
import { createExtraction, updateExtractionStatus } from "./extraction-queries";

/** The upload route's cap, shared so both ways in refuse the same size. */
export const EXTRACTION_MAX_BYTES = 20 * 1024 * 1024;
/** Content-addressed evidence keys (`src/lib/doc-register/storage.ts:69`); upload readings use `datasheets/…`. */
export const COMPARISON_READING_KEY_PREFIX = "objects/";

// In-memory rate limiter, moved unchanged from the upload route: 5 per user per hour.
const extractRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5;

/** True while `userId` is inside the one-hour window and under the five-extraction cap. */
export function checkExtractRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = extractRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    extractRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

/** Everything one extraction run needs; the caller has already validated and stored the bytes. */
export interface ExtractionRunInput {
  manufacturerId: number;
  r2Key: string;
  filename: string;
  bytes: ArrayBuffer;
  hints: ExtractionHints;
}

/** The three things a run can produce; the caller maps each to the response it already returns. */
export type ExtractionRunOutcome =
  | { kind: "extracted"; extractionId: number; data: ExtractedDatasheet }
  | { kind: "not_configured"; extractionId: number }
  | { kind: "failed"; extractionId: number; error: string };

/**
 * Create the extraction row, mark it extracting, run the model and save the reading. A missing API
 * key and a model failure both leave the row in `failed` with the message the route reports.
 */
export async function runDatasheetExtraction(
  db: D1Database,
  input: ExtractionRunInput,
): Promise<ExtractionRunOutcome> {
  const extractionId = await createExtraction(db, {
    manufacturer_id: input.manufacturerId,
    r2_key: input.r2Key,
    filename: input.filename,
    file_size_bytes: input.bytes.byteLength,
    extraction_model: UTILITY_MODEL,
  });
  await updateExtractionStatus(db, extractionId, { status: "extracting" });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    await updateExtractionStatus(db, extractionId, {
      status: "failed",
      error_message: "ANTHROPIC_API_KEY not configured",
    });
    return { kind: "not_configured", extractionId };
  }

  const extraction = await extractBatterySpecs(apiKey, input.bytes, input.hints);
  if (!extraction.success) {
    await updateExtractionStatus(db, extractionId, {
      status: "failed",
      error_message: extraction.error,
    });
    return { kind: "failed", extractionId, error: extraction.error };
  }

  await updateExtractionStatus(db, extractionId, {
    status: "review",
    extracted_data_json: JSON.stringify(extraction.data),
    extraction_confidence: extraction.data.confidence,
    batteries_extracted: extraction.data.batteries.length,
    discharge_rates_extracted: extraction.data.dischargeRates.length,
    page_count: extraction.data.pageCount,
  });
  return { kind: "extracted", extractionId, data: extraction.data };
}

/** The newest reading of one stored object for one manufacturer, or null (spec §2.3). */
export async function findReadingOfObject(
  db: D1Database,
  r2Key: string,
  manufacturerId: number,
): Promise<number | null> {
  const row = await db
    .prepare(
      `SELECT id FROM datasheet_extractions WHERE r2_key = ?1 AND manufacturer_id = ?2
         AND extracted_data_json IS NOT NULL AND status IN ('review', 'approved')
       ORDER BY id DESC LIMIT 1`,
    )
    .bind(r2Key, manufacturerId)
    .first<{ id: number }>();
  return row?.id ?? null;
}
