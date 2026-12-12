/**
 * Manufacturer matching logic for quote requests (EBATT-040 Sprint 4).
 * Stage 1 deterministic filtering: chemistry, capacity range, region, RFQ status.
 * Stage 2 AI scoring deferred — Phase 0 has ≤3 manufacturers.
 *
 * In-memory filtering after SELECT because D1 lacks JSON_CONTAINS.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ManufacturerMatch } from "../../../generated/types";
import type { VendorType } from "./schemas";
import { appliedCriteria, buildFiltersSummary, isRanked, type MatchCriterion } from "./match-summary";

// --- Raw D1 row type for manufacturer_profiles JOIN manufacturers ---

interface ManufacturerProfileDbRow {
  id: number;
  manufacturer_id: number;
  manufacturer_name: string;
  regions_served: string;
  chemistries_offered: string;
  min_capacity_ah: number | null;
  max_capacity_ah: number | null;
  voltage_ranges: string;
  typical_lead_time_days: number | null;
  certifications: string;
  notes: string | null;
  vendor_type: string | null;
}

// --- Public interfaces ---

export interface MatchCriteria {
  chemistry?: string;
  systemVoltage?: number;
  minCapacityAh?: number;
  deliveryRegion?: string;
  quantity?: number;
  vendorTypes?: VendorType[]; // when set, manufacturer.vendor_type must be in this set
}

/** Map an RFQ source_type to the manufacturer vendor_types eligible to receive it. */
export function vendorTypesForRfqScope(sourceType: string): VendorType[] {
  // EBATT-666 A4: an equipment_rack RFQ is a DC-system RFQ. A string literal (not
  // EQUIPMENT_SOURCE_TYPE) keeps equipment-rfq.ts and its 3D runtime graph out of this path.
  return sourceType === "dcsc_configurator" || sourceType === "equipment_rack"
    ? ["dc_system", "both"]
    : ["battery", "both"];
}

/**
 * Stage 1 match criteria for a stored quote (EBATT-646 / BF-9).
 *
 * The one builder the match preview and submit both use, so a submitted RFQ
 * writes RFQ rows for exactly the vendors its preview listed, vendor-type scope
 * included (EBATT-325). "any" chemistry is no filter; other fields filter only
 * when set.
 */
export function buildMatchCriteriaFromQuote(quote: {
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  deliveryRegion: string | null;
  quantity: number | null;
  sourceType: string;
}): MatchCriteria {
  const criteria: MatchCriteria = {
    vendorTypes: vendorTypesForRfqScope(quote.sourceType),
  };
  if (quote.chemistry && quote.chemistry !== "any") criteria.chemistry = quote.chemistry;
  if (quote.systemVoltage) criteria.systemVoltage = quote.systemVoltage;
  if (quote.minCapacityAh) criteria.minCapacityAh = quote.minCapacityAh;
  if (quote.deliveryRegion) criteria.deliveryRegion = quote.deliveryRegion;
  if (quote.quantity) criteria.quantity = quote.quantity;
  return criteria;
}

export interface MatchManufacturersOutput {
  matches: ManufacturerMatch[];
  totalCandidates: number;
  filtersSummary: string;
  /** EBATT-773: what matching evaluated. Absent when matching was not run (invitation-routed submit). */
  criteriaApplied?: MatchCriterion[];
}

// --- Helpers ---

/** Safely parse a JSON text column into an array, returning [] on failure. */
function parseJsonArray<T>(text: string | null | undefined): T[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// --- Query layer ---

/**
 * Fetch all manufacturer profiles that accept RFQs and are active,
 * JOINed to manufacturers table for name.
 */
export async function getActiveManufacturerProfiles(
  db: D1Database,
): Promise<ManufacturerProfileDbRow[]> {
  const result = await db
    .prepare(
      `SELECT mp.id, mp.manufacturer_id, m.name AS manufacturer_name,
              mp.regions_served, mp.chemistries_offered,
              mp.min_capacity_ah, mp.max_capacity_ah,
              mp.voltage_ranges, mp.typical_lead_time_days,
              mp.certifications, mp.notes, m.vendor_type
       FROM manufacturer_profiles mp
       JOIN manufacturers m ON mp.manufacturer_id = m.id
       WHERE mp.accepts_rfq = 1 AND mp.profile_status = 'active'`,
    )
    .all<ManufacturerProfileDbRow>();

  return result.results ?? [];
}

/**
 * Match manufacturers against RFQ criteria using deterministic Stage 1 filters.
 * Returns matches sorted by relevanceScore descending.
 * relevanceScore is null for every match when no ranking criterion applied (EBATT-773).
 */
export async function matchManufacturersForQuote(
  db: D1Database,
  criteria: MatchCriteria,
): Promise<MatchManufacturersOutput> {
  const profiles = await getActiveManufacturerProfiles(db);
  const totalCandidates = profiles.length;
  const applied = appliedCriteria(criteria);
  // EBATT-773 / OD-4: without chemistry, voltage or capacity there is nothing to rank on, so
  // the 1.0 starting score is not a fit and is not reported.
  const ranked = isRanked(applied);

  const matches: ManufacturerMatch[] = [];

  for (const profile of profiles) {
    const matchReasons: string[] = [];
    const concerns: string[] = [];
    let score = 1.0;
    let excluded = false;

    // Vendor-type scope filter (EBATT-325). Null/absent vendor_type ⇒ "battery".
    if (criteria.vendorTypes && criteria.vendorTypes.length > 0) {
      const vt = (profile.vendor_type ?? "battery") as VendorType;
      if (!criteria.vendorTypes.includes(vt)) {
        excluded = true;
        continue;
      }
      matchReasons.push(`Vendor type '${vt}' matches RFQ scope`);
    }

    const chemistries = parseJsonArray<string>(profile.chemistries_offered);
    const regions = parseJsonArray<string>(profile.regions_served);
    const voltages = parseJsonArray<number>(profile.voltage_ranges);

    // Chemistry filter
    if (criteria.chemistry) {
      const upperChem = criteria.chemistry.toUpperCase();
      const offered = chemistries.map((c) => c.toUpperCase());
      if (offered.length > 0 && !offered.includes(upperChem)) {
        excluded = true;
        continue;
      }
      if (offered.includes(upperChem)) {
        matchReasons.push(`Offers ${criteria.chemistry} chemistry`);
      } else if (offered.length === 0) {
        matchReasons.push("Chemistry not specified — may support any");
        concerns.push("Chemistry offering not confirmed");
        score -= 0.1;
      }
    }

    // Capacity range filter
    if (criteria.minCapacityAh != null) {
      const minCap = profile.min_capacity_ah;
      const maxCap = profile.max_capacity_ah;

      if (minCap != null && criteria.minCapacityAh < minCap) {
        excluded = true;
        continue;
      }
      if (maxCap != null && criteria.minCapacityAh > maxCap) {
        excluded = true;
        continue;
      }

      if (minCap != null || maxCap != null) {
        matchReasons.push("Capacity within manufacturer range");
        // Edge-of-range concern
        if (maxCap != null && criteria.minCapacityAh > maxCap * 0.9) {
          concerns.push("Requested capacity near upper limit");
          score -= 0.05;
        }
      } else {
        matchReasons.push("No capacity limits specified");
        concerns.push("Capacity range not confirmed");
        score -= 0.1;
      }
    }

    // Region filter
    if (criteria.deliveryRegion) {
      if (regions.length > 0 && !regions.includes(criteria.deliveryRegion)) {
        excluded = true;
        continue;
      }
      if (regions.includes(criteria.deliveryRegion)) {
        matchReasons.push(`Serves ${criteria.deliveryRegion.replace(/_/g, " ")}`);
      } else if (regions.length === 0) {
        matchReasons.push("Serves all regions");
        score -= 0.05;
      }
    }

    // Voltage range filter (non-excluding, informational)
    if (criteria.systemVoltage && voltages.length > 0) {
      if (voltages.includes(criteria.systemVoltage)) {
        matchReasons.push(`Supports ${criteria.systemVoltage}V systems`);
      } else {
        concerns.push(
          `${criteria.systemVoltage}V not in listed voltage ranges (${voltages.join(", ")}V)`,
        );
        score -= 0.1;
      }
    }

    // Lead time info (non-excluding)
    if (profile.typical_lead_time_days != null) {
      if (profile.typical_lead_time_days <= 30) {
        matchReasons.push(`Fast lead time (${profile.typical_lead_time_days} days)`);
      }
    }

    if (!excluded) {
      // Default reason if nothing specific matched
      if (matchReasons.length === 0) {
        matchReasons.push("Active manufacturer accepting RFQs");
      }

      matches.push({
        manufacturerId: profile.manufacturer_id,
        manufacturerName: profile.manufacturer_name,
        relevanceScore: ranked ? Math.max(0, Math.min(1, score)) : null,
        matchReasons,
        concerns,
      });
    }
  }

  // Sort by relevanceScore descending (all null when unranked), then by name for stability
  matches.sort((a, b) => {
    const diff = (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);
    if (diff !== 0) return diff;
    return a.manufacturerName.localeCompare(b.manufacturerName);
  });

  return {
    matches,
    totalCandidates,
    filtersSummary: buildFiltersSummary(criteria, applied),
    criteriaApplied: applied,
  };
}
