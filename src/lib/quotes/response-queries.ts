/**
 * D1 query functions for manufacturer quote responses (EBATT-040 Sprint 8).
 * Separate from queries.ts (buyer-facing) and manufacturer-queries.ts (RFQ reads)
 * to stay under the 300-line quality gate.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatterySnapshot } from "../../../generated/types";
import type { CreateQuoteResponse } from "./schemas";
import { type QuoteResponseDbRow, mapQuoteResponseRow, type QuoteResponseRow } from "./queries";

// --- Quote owner info for email notifications ---

interface QuoteOwnerInfoRow {
  title: string;
  email: string;
  first_name: string | null;
}

export interface QuoteOwnerInfo {
  title: string;
  email: string;
  firstName: string | null;
}

// --- Battery lookup row type ---

interface BatteryDbRow {
  id: number;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  weight_kg: number | null;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  design_life_years: number | null;
  /** Selected by the by-model lookup only; the snapshot SELECT does not read it. */
  deactivated_at?: number | null;
  manufacturer_name: string;
}

// --- Response creation params ---

export interface CreateResponseParams {
  quoteRequestId: string;
  manufacturerId: number;
  manufacturerUserId: string;
  data: CreateQuoteResponse;
  totalPriceAmount: number;
  batteryId: number | null;
  batterySnapshotJson: string;
}

// --- Query functions ---

/**
 * Check if a manufacturer has already submitted a response to a specific RFQ.
 * Used for idempotency — prevents duplicate submissions.
 */
export async function checkExistingResponse(
  db: D1Database,
  quoteRequestId: string,
  manufacturerId: number,
): Promise<QuoteResponseRow | null> {
  const row = await db
    .prepare(
      `SELECT qr.*, m.name as manufacturer_name
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       WHERE qr.quote_request_id = ? AND qr.manufacturer_id = ?
       LIMIT 1`,
    )
    .bind(quoteRequestId, manufacturerId)
    .first<QuoteResponseDbRow>();

  if (!row) return null;

  return mapQuoteResponseRow(row);
}

/**
 * Look up a battery by model name in the catalog.
 * Returns the battery row with manufacturer name, or null if not found.
 */
export async function lookupBatteryByModelName(
  db: D1Database,
  modelName: string,
): Promise<BatteryDbRow | null> {
  const row = await db
    .prepare(
      `SELECT b.id, b.model_name, b.chemistry, b.nominal_voltage,
              b.nominal_capacity_ah, b.weight_kg,
              b.length_mm, b.width_mm, b.height_mm,
              b.design_life_years, b.deactivated_at, m.name as manufacturer_name
       FROM batteries b
       JOIN manufacturers m ON b.manufacturer_id = m.id
       WHERE b.model_name = ?
       LIMIT 1`,
    )
    .bind(modelName)
    .first<BatteryDbRow>();

  return row;
}

/**
 * Build a battery snapshot from catalog data or submitted fields.
 * If batteryId matches a catalog entry, snapshot the full record.
 * Otherwise, build snapshot from the manufacturer's submitted fields.
 * Snapshot is immutable after INSERT — write-once by design.
 */
export async function getBatterySnapshot(
  db: D1Database,
  batteryId: number | null,
  submittedFields: {
    offeredModelName: string;
    offeredChemistry: string;
    offeredCapacityAh: number;
    offeredVoltage: number;
    manufacturerName: string;
  },
): Promise<BatterySnapshot> {
  const snapshotTimestamp = Math.floor(Date.now() / 1000);

  if (batteryId !== null) {
    const row = await db
      .prepare(
        `SELECT b.id, b.model_name, b.chemistry, b.nominal_voltage,
                b.nominal_capacity_ah, b.weight_kg,
                b.length_mm, b.width_mm, b.height_mm,
                b.design_life_years, m.name as manufacturer_name
         FROM batteries b
         JOIN manufacturers m ON b.manufacturer_id = m.id
         WHERE b.id = ?`,
      )
      .bind(batteryId)
      .first<BatteryDbRow>();

    if (row) {
      return {
        id: row.id,
        modelName: row.model_name,
        manufacturer: row.manufacturer_name,
        chemistry: row.chemistry,
        nominalVoltage: row.nominal_voltage,
        nominalCapacityAh: row.nominal_capacity_ah,
        weightKg: row.weight_kg ?? undefined,
        dimensions: {
          lengthMm: row.length_mm,
          widthMm: row.width_mm,
          heightMm: row.height_mm,
        },
        designLifeYears: row.design_life_years ?? undefined,
        snapshotTimestamp,
      };
    }
  }

  // Fallback: build snapshot from submitted fields
  return {
    modelName: submittedFields.offeredModelName,
    manufacturer: submittedFields.manufacturerName,
    chemistry: submittedFields.offeredChemistry,
    nominalVoltage: submittedFields.offeredVoltage,
    nominalCapacityAh: submittedFields.offeredCapacityAh,
    snapshotTimestamp,
  };
}

/**
 * Create a quote response: INSERT into quote_responses, UPDATE junction status
 * to 'responded', atomically increment response_count on quote_requests,
 * and transition quote status to 'responses_received' if first response.
 */
export async function createQuoteResponse(
  db: D1Database,
  params: CreateResponseParams,
): Promise<QuoteResponseRow> {
  const id = crypto.randomUUID();
  const { data, quoteRequestId, manufacturerId, manufacturerUserId, totalPriceAmount, batteryId, batterySnapshotJson } = params;

  // Step 1: INSERT the response
  await db
    .prepare(
      `INSERT INTO quote_responses (
        id, quote_request_id, manufacturer_id, manufacturer_user_id,
        battery_id, battery_snapshot_json,
        offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage,
        unit_price_amount, unit_price_currency, total_price_amount,
        quantity_offered, lead_time_days,
        shipping_cost_amount, shipping_cost_currency, shipping_method,
        incoterm, origin_country,
        warranty_years, warranty_terms, payment_terms,
        valid_until, conditions_text, meets_spec, compliance_notes,
        status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
    )
    .bind(
      id,
      quoteRequestId,
      manufacturerId,
      manufacturerUserId,
      batteryId,
      batterySnapshotJson,
      data.offeredModelName,
      data.offeredChemistry,
      data.offeredCapacityAh,
      data.offeredVoltage,
      data.unitPriceAmount,
      data.unitPriceCurrency ?? "USD",
      totalPriceAmount,
      data.quantityOffered,
      data.leadTimeDays,
      data.shippingCostAmount ?? null,
      data.shippingCostCurrency ?? null,
      data.shippingMethod ?? null,
      data.incoterm,
      data.originCountry,
      data.warrantyYears ?? null,
      data.warrantyTerms ?? null,
      data.paymentTerms ?? null,
      data.validUntil ?? null,
      data.conditionsText ?? null,
      data.meetsSpec === undefined || data.meetsSpec === null ? null : data.meetsSpec ? 1 : 0,
      data.complianceNotes ?? null,
    )
    .run();

  // Step 2: UPDATE junction status to 'responded'
  await db
    .prepare(
      `UPDATE quote_request_manufacturers
       SET status = 'responded'
       WHERE quote_request_id = ? AND manufacturer_id = ?`,
    )
    .bind(quoteRequestId, manufacturerId)
    .run();

  // Step 3: Atomic increment response_count + conditional status transition
  await db
    .prepare(
      `UPDATE quote_requests
       SET response_count = response_count + 1,
           status = CASE
             WHEN response_count = 0 THEN 'responses_received'
             ELSE status
           END,
           updated_at = unixepoch()
       WHERE id = ?`,
    )
    .bind(quoteRequestId)
    .run();

  // Fetch the created row with manufacturer name
  const row = await db
    .prepare(
      `SELECT qr.*, m.name as manufacturer_name
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       WHERE qr.id = ?`,
    )
    .bind(id)
    .first<QuoteResponseDbRow>();

  if (!row) {
    throw new Error("Failed to retrieve created quote response");
  }

  return mapQuoteResponseRow(row);
}

/**
 * Get the quote request owner's info for email notification.
 * Returns engineer's email, name, and quote title — or null if not found.
 */
export async function getQuoteOwnerInfo(
  db: D1Database,
  quoteRequestId: string,
): Promise<QuoteOwnerInfo | null> {
  const row = await db
    .prepare(
      `SELECT qr.title, u.email, u.first_name
       FROM quote_requests qr
       JOIN users u ON qr.user_id = u.id
       WHERE qr.id = ?`,
    )
    .bind(quoteRequestId)
    .first<QuoteOwnerInfoRow>();

  if (!row) return null;

  return {
    title: row.title,
    email: row.email,
    firstName: row.first_name,
  };
}

/**
 * Get manufacturer company name by ID.
 * Used for email notification and battery snapshot.
 */
export async function getManufacturerName(
  db: D1Database,
  manufacturerId: number,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT name FROM manufacturers WHERE id = ?`)
    .bind(manufacturerId)
    .first<{ name: string }>();

  return row?.name ?? null;
}
