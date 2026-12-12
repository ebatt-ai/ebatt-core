/**
 * Pure mapping functions: workflow state → logistics engine params.
 * EBATT-051 Sprint 5.
 *
 * Maps stored workflow requirements/sizing results to the parameter shape
 * expected by calculateLogistics() in logistics-calculator.ts.
 */
import type { ProjectWorkflow } from './schemas';
import { isSupportedCountry } from '@/lib/logistics/hs-codes';

/** Logistics input parameters extracted from workflow state. */
export interface LogisticsInput {
  chemistry: string;
  batteryDimensions: { lengthMm: number; widthMm: number; heightMm: number };
  batteryWeightKg: number;
  quantity: number;
  originCountry?: string;
  destinationCountry?: string;
  dimensionsEstimated?: boolean;
  /** True only when the chemistry default weight was applied (EBATT-663 D3). */
  weightEstimated?: boolean;
  /** True only when the literal quantity 1 was applied (EBATT-663 D3). */
  quantityEstimated?: boolean;
}

/** Chemistry normalization: project/user free-text → logistics engine enum values. */
const CHEMISTRY_MAP: Record<string, string> = {
  vrla: 'VRLA',
  'valve regulated lead acid': 'VRLA',
  agm: 'VRLA',
  gel: 'VRLA',
  'sealed lead acid': 'VRLA',
  sla: 'VRLA',
  vla: 'VLA',
  'vented lead acid': 'VLA',
  'flooded lead acid': 'VLA',
  flooded: 'VLA',
  lifepo4: 'LiFePO4',
  lfp: 'LiFePO4',
  'lithium iron phosphate': 'LiFePO4',
  lithium: 'LiFePO4',
  nicd: 'NiCd',
  'nickel cadmium': 'NiCd',
  nicad: 'NiCd',
  nmc: 'Li-ion NMC',
  'li-ion nmc': 'Li-ion NMC',
  nca: 'Li-ion NCA',
  'li-ion nca': 'Li-ion NCA',
  lto: 'LTO',
};

/** Default battery weights by chemistry (kg), used when weight not available. */
const DEFAULT_WEIGHT_KG: Record<string, number> = {
  VRLA: 30,
  VLA: 35,
  LiFePO4: 12,
  NiCd: 20,
  'Li-ion NMC': 10,
  'Li-ion NCA': 10,
  LTO: 14,
};

/** Default battery dimensions by chemistry (mm), used when dimensions not available. */
const DEFAULT_DIMENSIONS: Record<string, { lengthMm: number; widthMm: number; heightMm: number }> = {
  VRLA: { lengthMm: 522, widthMm: 238, heightMm: 218 },
  VLA: { lengthMm: 210, widthMm: 175, heightMm: 330 },
  LiFePO4: { lengthMm: 280, widthMm: 168, heightMm: 210 },
  NiCd: { lengthMm: 350, widthMm: 170, heightMm: 250 },
  'Li-ion NMC': { lengthMm: 300, widthMm: 180, heightMm: 220 },
  'Li-ion NCA': { lengthMm: 300, widthMm: 180, heightMm: 220 },
  LTO: { lengthMm: 280, widthMm: 168, heightMm: 210 },
};

const UNIVERSAL_DIMENSIONS = { lengthMm: 400, widthMm: 200, heightMm: 250 };
const UNIVERSAL_WEIGHT_KG = 20;

/**
 * Normalize a free-text chemistry string to a logistics engine chemistry value.
 * Returns null if no match found.
 */
export function normalizeChemistry(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  return CHEMISTRY_MAP[key] ?? null;
}

/**
 * English names and common aliases accepted from free text, mapped to the
 * codes the rate tables use (SUPPORTED_COUNTRIES). Fixed by PRD D1; extending
 * it needs an owner decision and cited rate data, or the code would have no row.
 */
const COUNTRY_ALIASES: Record<string, string> = {
  australia: 'AU',
  'united states': 'US',
  usa: 'US',
  'united kingdom': 'UK',
  'great britain': 'UK',
  gb: 'UK',
  china: 'CN',
  japan: 'JP',
  'south korea': 'KR',
  korea: 'KR',
  india: 'IN',
  singapore: 'SG',
  'united arab emirates': 'AE',
  uae: 'AE',
  'european union': 'EU',
  'new zealand': 'NZ',
};

/**
 * Normalise a free-text country to the code SUPPORTED_COUNTRIES uses (PRD D1).
 *
 * - A code in SUPPORTED_COUNTRIES passes through upper-cased ('nz' -> 'NZ').
 * - A case-insensitive name or alias maps to its code ('New Zealand' -> 'NZ').
 * - Anything else is returned trimmed and otherwise unchanged ('Freedonia',
 *   'de'), so an unsupported value stays visible rather than being guessed at.
 *
 * The alias lookup reads own properties only (EBATT-655 amendment A1): a plain
 * index would resolve 'constructor' or '__proto__' to inherited members instead
 * of returning the input string.
 */
export function normalizeCountryCode(raw: string): string {
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (isSupportedCountry(upper)) return upper;
  const key = trimmed.toLowerCase();
  return Object.prototype.hasOwnProperty.call(COUNTRY_ALIASES, key)
    ? COUNTRY_ALIASES[key]
    : trimmed;
}

/** Normalise an optional country argument; absent or blank stays absent. */
function normalizeOptionalCountry(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return normalizeCountryCode(raw) || undefined;
}

/**
 * Map a project workflow to logistics engine input parameters.
 * originCountry and destinationCountry are passed from user input
 * (collected via requestStructuredInput).
 * Returns null if no chemistry can be determined.
 */
export function mapWorkflowToLogisticsInput(
  workflow: ProjectWorkflow,
  originCountry?: string,
  destinationCountry?: string,
): LogisticsInput | null {
  const reqs = workflow.requirements;
  const sizing = workflow.sizingResult;

  // Chemistry is required for logistics (hazmat classification depends on it)
  const rawChemistry = typeof reqs?.chemistry === 'string' ? reqs.chemistry : null;
  if (!rawChemistry) return null;

  const chemistry = normalizeChemistry(rawChemistry) ?? rawChemistry.toUpperCase();

  // Battery dimensions: from sizing result battery data or defaults
  let batteryDimensions: { lengthMm: number; widthMm: number; heightMm: number } | null = null;
  let dimensionsEstimated = false;

  // Try sizing result battery dimensions first
  const batteryData = sizing?.batteryData as Record<string, unknown> | undefined;
  if (batteryData?.length_mm != null && batteryData?.width_mm != null && batteryData?.height_mm != null) {
    const l = Number(batteryData.length_mm);
    const w = Number(batteryData.width_mm);
    const h = Number(batteryData.height_mm);
    if (l > 0 && w > 0 && h > 0) {
      batteryDimensions = { lengthMm: l, widthMm: w, heightMm: h };
    }
  }

  // Fallback: requirements battery dimensions
  if (!batteryDimensions) {
    const reqDims = reqs?.batteryDimensions as Record<string, unknown> | undefined;
    if (reqDims?.lengthMm != null && reqDims?.widthMm != null && reqDims?.heightMm != null) {
      const l = Number(reqDims.lengthMm);
      const w = Number(reqDims.widthMm);
      const h = Number(reqDims.heightMm);
      if (l > 0 && w > 0 && h > 0) {
        batteryDimensions = { lengthMm: l, widthMm: w, heightMm: h };
      }
    }
  }

  // Fallback B: chemistry-based default dimensions
  if (!batteryDimensions) {
    batteryDimensions = DEFAULT_DIMENSIONS[chemistry] ?? UNIVERSAL_DIMENSIONS;
    dimensionsEstimated = true;
  }

  // Battery weight: from requirements or chemistry-based default
  let batteryWeightKg: number;
  let weightEstimated = false;
  if (reqs?.batteryWeightKg != null) {
    batteryWeightKg = Number(reqs.batteryWeightKg);
  } else {
    batteryWeightKg = DEFAULT_WEIGHT_KG[chemistry] ?? UNIVERSAL_WEIGHT_KG;
    weightEstimated = true;
  }

  // Quantity: from requirements or sizing result cell count
  let quantity: number;
  let quantityEstimated = false;
  if (reqs?.quantity != null && Number(reqs.quantity) > 0) {
    quantity = Number(reqs.quantity);
  } else if (sizing?.numberOfCells != null && Number(sizing.numberOfCells) > 0) {
    quantity = Number(sizing.numberOfCells);
  } else if (sizing?.minimumCells != null && Number(sizing.minimumCells) > 0) {
    quantity = Number(sizing.minimumCells);
  } else {
    quantity = 1;
    quantityEstimated = true;
  }

  return {
    chemistry,
    batteryDimensions,
    batteryWeightKg,
    quantity,
    originCountry: normalizeOptionalCountry(originCountry),
    destinationCountry: normalizeOptionalCountry(destinationCountry),
    dimensionsEstimated: dimensionsEstimated || undefined,
    weightEstimated: weightEstimated || undefined,
    quantityEstimated: quantityEstimated || undefined,
  };
}

/**
 * Format a logistics result into a human-readable summary string
 * for step-result reporting via reportResult().
 */
export function formatLogisticsResultSummary(
  result: Record<string, unknown>,
): string {
  const hazmat = result.hazmat as Record<string, unknown> | undefined;
  const containerization = result.containerization as Record<string, unknown> | undefined;
  const landedCost = result.landedCost as Record<string, unknown> | undefined;

  const parts: string[] = [];

  if (hazmat?.unNumber) {
    parts.push(`UN${hazmat.unNumber}`);
  }
  if (hazmat?.hazardClass) {
    parts.push(`Class ${hazmat.hazardClass}`);
  }
  if (containerization?.containersRequired != null) {
    const count = Number(containerization.containersRequired);
    parts.push(`${count} container${count !== 1 ? 's' : ''}`);
  }
  if (containerization?.containerType) {
    parts.push(String(containerization.containerType));
  }
  if (landedCost?.estimateComplete === false) {
    parts.push('landed cost partial — freight not estimated');
  } else if (landedCost?.totalLandedCostUsd != null) {
    const cost = Number(landedCost.totalLandedCostUsd);
    parts.push(`$${cost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  }

  return parts.length > 0 ? parts.join(', ') : 'Logistics assessment completed';
}
