/**
 * D1 CRUD for user-scoped battery data (EBATT-048).
 * Tables: user_batteries, user_discharge_rates, user_datasheet_extractions.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { ensurePersonalOrg } from "@/lib/orgs/queries";
import type {
  UserBatteryRow,
  UserExtractionRow,
  UserExtractionStatus,
  UserBatteryInput,
  UserDischargeRateInput,
} from "./schemas";
import {
  catalogueRateQualityFinding,
  CATALOGUE_RATE_WATTS_CAUSE,
} from "@/lib/batteries/discharge-writer";

/** Maximum batteries a single user can store. */
export const MAX_USER_BATTERIES = 50;

/**
 * The saver's personal organisation id (0093's scheme: organisations.personal_user_id = userId).
 * Resolved once per save; creates the personal org + owner membership on first use. Never returns
 * NULL: a battery is never inserted without an owning organisation.
 */
async function resolvePersonalOrgId(db: D1Database, userId: string): Promise<string> {
  const existing = await db
    .prepare("SELECT id FROM organisations WHERE personal_user_id = ?")
    .bind(userId)
    .first<{ id: string }>();
  if (existing) return existing.id;

  await ensurePersonalOrg(db, userId);
  const created = await db
    .prepare("SELECT id FROM organisations WHERE personal_user_id = ?")
    .bind(userId)
    .first<{ id: string }>();
  if (!created) throw new Error("personal organisation could not be resolved");
  return created.id;
}

/** Create a new user_datasheet_extractions record. Returns the extraction ID. */
export async function createUserExtraction(
  db: D1Database,
  input: {
    userId: string;
    filename: string;
    r2Key: string | null;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO user_datasheet_extractions (id, user_id, filename, r2_key, status)
       VALUES (?, ?, ?, ?, 'pending')`,
    )
    .bind(id, input.userId, input.filename, input.r2Key)
    .run();
  return id;
}

/** Get a user extraction by ID with user_id ownership guard. Returns null if not found or wrong user. */
export async function getUserExtractionById(
  db: D1Database,
  id: string,
  userId: string,
): Promise<UserExtractionRow | null> {
  const row = await db
    .prepare("SELECT * FROM user_datasheet_extractions WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<UserExtractionRow>();
  return row ?? null;
}

/** Update extraction status and optionally set extracted_data. */
export async function updateUserExtractionStatus(
  db: D1Database,
  id: string,
  update: {
    status: UserExtractionStatus;
    extractedData?: string;
  },
): Promise<void> {
  if (update.extractedData !== undefined) {
    await db
      .prepare(
        "UPDATE user_datasheet_extractions SET status = ?, extracted_data = ? WHERE id = ?",
      )
      .bind(update.status, update.extractedData, id)
      .run();
  } else {
    await db
      .prepare("UPDATE user_datasheet_extractions SET status = ? WHERE id = ?")
      .bind(update.status, id)
      .run();
  }
}

/** Count how many batteries a user currently has. */
export async function getUserBatteryCount(
  db: D1Database,
  userId: string,
): Promise<number> {
  const result = await db
    .prepare("SELECT COUNT(*) as count FROM user_batteries WHERE user_id = ?")
    .bind(userId)
    .first<{ count: number }>();
  return result?.count ?? 0;
}

/**
 * Save extracted batteries + discharge rates to user_batteries and user_discharge_rates.
 * Sequential INSERTs (same pre-existing pattern as createQuoteResponse, admin approve).
 * Returns array of created battery IDs.
 */
export async function saveUserBatteries(
  db: D1Database,
  userId: string,
  extractionId: string,
  manufacturer: string | null,
  batteries: UserBatteryInput[],
  dischargeRates: UserDischargeRateInput[],
  r2Key: string | null,
  /** Out-parameter: one line per saved battery whose own series implies >1.2x its rating. */
  warnings: string[] = [],
): Promise<string[]> {
  const batteryIds: string[] = [];
  const personalOrgId = await resolvePersonalOrgId(db, userId);

  // Group discharge rates by model_name for efficient lookup
  const ratesByModel = new Map<string, UserDischargeRateInput[]>();
  for (const rate of dischargeRates) {
    const existing = ratesByModel.get(rate.model_name) ?? [];
    existing.push(rate);
    ratesByModel.set(rate.model_name, existing);
  }

  for (const bat of batteries) {
    const batteryId = crypto.randomUUID();
    batteryIds.push(batteryId);

    await db
      .prepare(
        `INSERT INTO user_batteries
          (id, user_id, org_id, source_extraction_id, manufacturer, model_name, product_range,
           chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
           weight_kg, length_mm, width_mm, height_mm, design_life_years, datasheet_r2_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        batteryId,
        userId,
        personalOrgId,
        extractionId,
        manufacturer ?? null,
        bat.model_name,
        bat.product_range ?? null,
        bat.chemistry,
        bat.nominal_voltage,
        bat.cell_count ?? null,
        bat.nominal_capacity_ah,
        bat.weight_kg ?? null,
        bat.length_mm ?? null,
        bat.width_mm ?? null,
        bat.height_mm ?? null,
        bat.design_life_years ?? null,
        r2Key,
      )
      .run();

    // Insert discharge rates for this battery
    const rates = ratesByModel.get(bat.model_name) ?? [];
    const finding = catalogueRateQualityFinding(
      {
        model_name: bat.model_name,
        chemistry: bat.chemistry,
        nominal_capacity_ah: bat.nominal_capacity_ah,
      },
      rates,
    );
    if (finding) {
      warnings.push(`${finding} ${CATALOGUE_RATE_WATTS_CAUSE}; the battery was saved anyway.`);
    }
    for (const rate of rates) {
      await db
        .prepare(
          `INSERT INTO user_discharge_rates
            (user_battery_id, end_voltage_vpc, duration_minutes, amps)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(batteryId, rate.end_voltage_vpc, rate.duration_minutes, rate.amps)
        .run();
    }
  }

  return batteryIds;
}

/** Get all batteries for a user. */
export async function getUserBatteries(
  db: D1Database,
  userId: string,
): Promise<UserBatteryRow[]> {
  const result = await db
    .prepare(
      "SELECT * FROM user_batteries WHERE user_id = ? ORDER BY created_at DESC",
    )
    .bind(userId)
    .all<UserBatteryRow>();
  return result.results ?? [];
}

/** Discharge rate row shape from user_discharge_rates table. */
export interface UserDischargeRateRow {
  id: number;
  user_battery_id: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/** Battery detail with discharge rates. */
export interface UserBatteryDetail extends UserBatteryRow {
  dischargeRates: UserDischargeRateRow[];
}

/** Get a single battery by ID with user_id ownership guard. Returns battery + discharge rates, or null. */
export async function getUserBatteryById(
  db: D1Database,
  id: string,
  userId: string,
): Promise<UserBatteryDetail | null> {
  const battery = await db
    .prepare("SELECT * FROM user_batteries WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<UserBatteryRow>();

  if (!battery) return null;

  const rates = await db
    .prepare(
      "SELECT * FROM user_discharge_rates WHERE user_battery_id = ? ORDER BY end_voltage_vpc ASC, duration_minutes ASC",
    )
    .bind(id)
    .all<UserDischargeRateRow>();

  return { ...battery, dischargeRates: rates.results ?? [] };
}

/** Delete a user battery and its discharge rates. Manual cascade since D1 STRICT tables may not honor ON DELETE CASCADE. */
export async function deleteUserBattery(
  db: D1Database,
  id: string,
  userId: string,
): Promise<boolean> {
  // Verify ownership first
  const battery = await db
    .prepare("SELECT id FROM user_batteries WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<{ id: string }>();

  if (!battery) return false;

  // Delete discharge rates first (manual cascade)
  await db
    .prepare("DELETE FROM user_discharge_rates WHERE user_battery_id = ?")
    .bind(id)
    .run();

  // Delete the battery
  await db
    .prepare("DELETE FROM user_batteries WHERE id = ?")
    .bind(id)
    .run();

  return true;
}
