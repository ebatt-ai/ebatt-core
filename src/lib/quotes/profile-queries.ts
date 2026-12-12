/**
 * Manufacturer self-service profile query functions (EBATT-040 Sprint 12).
 * Separate from manufacturer-queries.ts to keep both files under 300-line gate.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  ManufacturerProfile,
  ManufacturerProfileStatus,
} from "../../../generated/types";
import type { UpdateManufacturerProfile, VendorType } from "./schemas";

// --- D1 row type (snake_case from SQL) ---

interface ProfileDbRow {
  id: number;
  manufacturer_id: number;
  regions_served: string;
  chemistries_offered: string;
  min_order_value_usd: number | null;
  typical_lead_time_days: number | null;
  accepts_rfq: number;
  max_capacity_ah: number | null;
  min_capacity_ah: number | null;
  voltage_ranges: string;
  certifications: string;
  profile_status: string;
  notes: string | null;
  created_at: number;
  updated_at: number;
  manufacturer_name: string;
  country: string | null;
  vendor_type: string | null;
}

export interface ManufacturerProfileWithName extends ManufacturerProfile {
  manufacturerName: string;
  country: string | null;
  vendorType: VendorType;
}

function parseJsonArray<T>(json: string | null | undefined): T[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapProfileRow(row: ProfileDbRow): ManufacturerProfileWithName {
  return {
    id: row.id,
    manufacturerId: row.manufacturer_id,
    regionsServed: parseJsonArray(row.regions_served),
    chemistriesOffered: parseJsonArray(row.chemistries_offered),
    minOrderValueUsd: row.min_order_value_usd,
    typicalLeadTimeDays: row.typical_lead_time_days,
    acceptsRfq: row.accepts_rfq === 1,
    maxCapacityAh: row.max_capacity_ah,
    minCapacityAh: row.min_capacity_ah,
    voltageRanges: parseJsonArray(row.voltage_ranges),
    certifications: parseJsonArray(row.certifications),
    profileStatus: row.profile_status as ManufacturerProfileStatus,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    manufacturerName: row.manufacturer_name,
    country: row.country,
    vendorType: (row.vendor_type ?? "battery") as VendorType,
  };
}

/**
 * Get a manufacturer's profile by their manufacturer ID.
 * JOINs manufacturers table for company name.
 * Returns null if no profile exists.
 */
export async function getManufacturerProfile(
  db: D1Database,
  manufacturerId: number,
): Promise<ManufacturerProfileWithName | null> {
  const row = await db
    .prepare(
      `SELECT mp.*, m.name AS manufacturer_name, m.country, m.vendor_type
       FROM manufacturer_profiles mp
       JOIN manufacturers m ON m.id = mp.manufacturer_id
       WHERE mp.manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .first<ProfileDbRow>();

  if (!row) return null;
  return mapProfileRow(row);
}

/**
 * Update a manufacturer's profile with partial fields.
 * JSON-serializes array columns (regionsServed, chemistriesOffered, voltageRanges, certifications).
 * Returns number of rows changed (0 = profile not found).
 */
export async function updateManufacturerProfile(
  db: D1Database,
  manufacturerId: number,
  data: UpdateManufacturerProfile,
): Promise<{ changes: number }> {
  const setClauses: string[] = [];
  const binds: unknown[] = [];

  if (data.regionsServed !== undefined) {
    setClauses.push("regions_served = ?");
    binds.push(JSON.stringify(data.regionsServed));
  }
  if (data.chemistriesOffered !== undefined) {
    setClauses.push("chemistries_offered = ?");
    binds.push(JSON.stringify(data.chemistriesOffered));
  }
  if (data.minOrderValueUsd !== undefined) {
    setClauses.push("min_order_value_usd = ?");
    binds.push(data.minOrderValueUsd);
  }
  if (data.typicalLeadTimeDays !== undefined) {
    setClauses.push("typical_lead_time_days = ?");
    binds.push(data.typicalLeadTimeDays);
  }
  if (data.acceptsRfq !== undefined) {
    setClauses.push("accepts_rfq = ?");
    binds.push(data.acceptsRfq ? 1 : 0);
  }
  if (data.maxCapacityAh !== undefined) {
    setClauses.push("max_capacity_ah = ?");
    binds.push(data.maxCapacityAh);
  }
  if (data.minCapacityAh !== undefined) {
    setClauses.push("min_capacity_ah = ?");
    binds.push(data.minCapacityAh);
  }
  if (data.voltageRanges !== undefined) {
    setClauses.push("voltage_ranges = ?");
    binds.push(JSON.stringify(data.voltageRanges));
  }
  if (data.certifications !== undefined) {
    setClauses.push("certifications = ?");
    binds.push(JSON.stringify(data.certifications));
  }
  if (data.notes !== undefined) {
    setClauses.push("notes = ?");
    binds.push(data.notes);
  }

  let changes = 0;

  if (setClauses.length > 0) {
    setClauses.push("updated_at = unixepoch()");
    const r = await db
      .prepare(
        `UPDATE manufacturer_profiles SET ${setClauses.join(", ")} WHERE manufacturer_id = ?`,
      )
      .bind(...binds, manufacturerId)
      .run();
    changes += r.meta.changes;
  }

  // vendor_type lives on the base `manufacturers` table, not the profile — write
  // it cross-table so a vendorType-only update still reports changes > 0
  // (otherwise the route's `changes === 0 → 404` guard would 500 the UX).
  if (data.vendorType !== undefined) {
    const r = await db
      .prepare("UPDATE manufacturers SET vendor_type = ? WHERE id = ?")
      .bind(data.vendorType, manufacturerId)
      .run();
    changes += r.meta.changes;
  }

  return { changes };
}
