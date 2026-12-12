/**
 * EBATT-316 Sprint 1 — pure promotion-readiness derivation for Atlas products.
 * Single source of truth for "promotable": EBATT-316's routes (Sprints 2-4) display
 * it, EBATT-317's promote gate reuses it. Pure leaf (type-only import, zero runtime
 * deps). DARK this sprint (no importer until Sprint 2/4), mirroring EBATT-315.
 */
import type {
  CurationRow,
  MappedChemistry,
  ProductDischargeRate, // EBATT-490 — type-only; the pure-leaf property above holds
} from "@/lib/atlas/curation-schemas"; // EBATT-315

/**
 * Atlas chemistry → core-catalog default map. Only these four have IEEE 485 Kt
 * tables; any other atlas enum value is `unsupported`. `lead_acid` is ambiguous
 * (defaults to VLA; reviewer may correct to VRLA via curation.chemistry_mapped).
 */
export const CHEMISTRY_DEFAULT_MAP: Readonly<Record<string, MappedChemistry>> = {
  vrla: "VRLA",
  lifepo4: "LiFePO4",
  nickel_cadmium: "NiCd",
  lead_acid: "VLA",
};

export const UNSUPPORTED_CHEMISTRY_MESSAGE =
  "Chemistry not supported by the sizing catalog — IEEE 485 Kt tables exist only for VLA/VRLA/LiFePO4/NiCd.";

/**
 * EBATT-490 — the 8-hour sizing anchor, in minutes.
 *
 * NOT the same number as discharge-rules.ts's MAX_DURATION_MINUTES (also 480),
 * which is DR-DUR-001's upper CAP on an accepted duration: that one REJECTS rows
 * above it, this one LOOKS FOR a row exactly at it. Same value, opposite
 * meaning, different concern. Do not import one for the other.
 */
export const DISCHARGE_ANCHOR_MINUTES = 480;

export type ChemistryStatus = "unsupported" | "unconfirmed" | "confirmed";

export interface AtlasProductSpecSource {
  chemistry: string; // atlas 10-value enum
  voltage_nominal: number | null;
  capacity_ah: number | null;
  model_number: string;
}

export interface ProductReadiness {
  specs_complete: boolean;
  missing_fields: string[]; // named batteries NOT NULL columns still unresolvable
  chemistry_status: ChemistryStatus;
  chemistry_mapped: MappedChemistry | null; // effective (curation override ?? default map)
  discharge_row_count: number;
  /**
   * EBATT-490 — ADVISORY ONLY, never a promotion gate. True when NO rate row
   * sits at exactly DISCHARGE_ANCHOR_MINUTES, at ANY end voltage. The check is
   * deliberately end-voltage-agnostic: an Atlas product carries no per-product
   * EODV (EODV_POLICY is per chemistry; DEFAULT_EODV_VPC is a calculator
   * default), so the PRD's "at the effective EODV" has no definition here
   * (plan DP-4). A zero-row product is trivially anchor-missing.
   */
  discharge_anchor_480_missing: boolean;
}

/** The six `batteries` NOT NULL columns, in the canonical order EBATT-318 renders. */
const REQUIRED_SPEC_FIELDS = [
  "nominal_voltage",
  "nominal_capacity_ah",
  "cell_count",
  "length_mm",
  "width_mm",
  "height_mm",
] as const;

/**
 * Chemistry status + effective mapped chemistry. R1: an atlas-unsupported
 * chemistry is NOT rescued by a curation.chemistry_mapped override (reclassifying
 * would produce wrong IEEE 485 sizing). `confirmed` needs the reviewer flag.
 */
function deriveChemistry(
  product: AtlasProductSpecSource,
  curation: CurationRow | null,
): Pick<ProductReadiness, "chemistry_status" | "chemistry_mapped"> {
  const defaultMapped = CHEMISTRY_DEFAULT_MAP[product.chemistry] ?? null;
  if (defaultMapped === null) {
    return { chemistry_status: "unsupported", chemistry_mapped: null };
  }
  const chemistry_mapped = curation?.chemistry_mapped ?? defaultMapped;
  const chemistry_status: ChemistryStatus =
    curation?.chemistry_confirmed === true && chemistry_mapped !== null
      ? "confirmed"
      : "unconfirmed";
  return { chemistry_status, chemistry_mapped };
}

/**
 * REQUIRED_SPEC_FIELDS still unresolvable, in canonical order. Precedence:
 * corrected_* (curation) ?? atlas; cell_count/dims come only from curation. Loose
 * `!= null` catches both SQL NULL→null and CurationRow NULL numeric→undefined.
 */
function missingSpecFields(
  product: AtlasProductSpecSource,
  curation: CurationRow | null,
): string[] {
  const resolvable: Record<(typeof REQUIRED_SPEC_FIELDS)[number], boolean> = {
    nominal_voltage:
      (curation?.corrected_nominal_voltage ?? product.voltage_nominal) != null,
    nominal_capacity_ah:
      (curation?.corrected_capacity_ah ?? product.capacity_ah) != null,
    cell_count: curation?.cell_count != null,
    length_mm: curation?.length_mm != null,
    width_mm: curation?.width_mm != null,
    height_mm: curation?.height_mm != null,
  };
  return REQUIRED_SPEC_FIELDS.filter((field) => !resolvable[field]);
}

/**
 * Per-product review readiness. `specs_complete` is PURELY the six batteries NOT
 * NULL columns — NOT chemistry, NOT discharge rows. "Promotable" (specs_complete
 * && chemistry_status === "confirmed" && discharge_row_count > 0) is EBATT-317's.
 *
 * EBATT-490 — takes the rates ARRAY rather than a pre-computed count so every
 * derived discharge fact has ONE source and cannot drift. Every caller already
 * holds this array, so this costs zero additional SQL and zero extra D1 round
 * trips. Type-only import, so the pure-leaf property at :1-6 still holds.
 */
export function deriveReadiness(
  product: AtlasProductSpecSource,
  curation: CurationRow | null,
  rates: ProductDischargeRate[],
): ProductReadiness {
  const { chemistry_status, chemistry_mapped } = deriveChemistry(
    product,
    curation,
  );
  const missing_fields = missingSpecFields(product, curation);
  return {
    specs_complete: missing_fields.length === 0,
    missing_fields,
    chemistry_status,
    chemistry_mapped,
    discharge_row_count: rates.length,
    discharge_anchor_480_missing: !rates.some(
      (r) => r.duration_minutes === DISCHARGE_ANCHOR_MINUTES,
    ),
  };
}
