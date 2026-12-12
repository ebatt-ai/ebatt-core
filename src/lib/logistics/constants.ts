/**
 * Logistics Constants (EBATT-042)
 *
 * UN number lookup tables, container specifications, packing rules,
 * and regulatory label requirements for battery shipping.
 *
 * Sources:
 * - UN Recommendations on Dangerous Goods (Rev. 23)
 * - IMDG Code (Amendment 42-24)
 * - IATA DGR (65th Edition)
 * - ADR 2025
 * - ISO 668 container dimensions
 */

import type {
  ContainerSpec,
  ContainerType,
  HazardClass,
  HazmatClassification,
  LithiumPackingType,
  LogisticsChemistry,
  PackingGroup,
  PalletSpec,
  PalletType,
  TransportMode,
} from './types';

// ===== UN Number Classification =====

/** Base UN number lookup by chemistry. Lithium depends on packingType. */
interface UnClassificationEntry {
  unNumber: string;
  properShippingName: string;
  hazardClass: HazardClass;
  packingGroup: PackingGroup | null;
  specialProvisions: string[];
}

type LithiumUnEntry = Record<LithiumPackingType, UnClassificationEntry>;

/** UN classification for lead-acid and nickel-cadmium chemistries. */
const ACID_ALKALI_CLASSIFICATIONS: Record<string, UnClassificationEntry> = {
  VRLA: {
    unNumber: 'UN2800',
    properShippingName: 'Batteries, wet, non-spillable',
    hazardClass: '8',
    packingGroup: 'III',
    specialProvisions: ['SP238', 'SP295'],
  },
  VLA: {
    unNumber: 'UN2794',
    properShippingName: 'Batteries, wet, filled with acid',
    hazardClass: '8',
    packingGroup: 'III',
    specialProvisions: ['SP295'],
  },
  NiCd: {
    unNumber: 'UN2795',
    properShippingName: 'Batteries, wet, filled with alkali',
    hazardClass: '8',
    packingGroup: 'III',
    specialProvisions: ['SP295'],
  },
};

/** UN classification for lithium-ion chemistries (varies by packing type). */
const LITHIUM_CLASSIFICATION: LithiumUnEntry = {
  standalone: {
    unNumber: 'UN3480',
    properShippingName: 'Lithium ion batteries',
    hazardClass: '9',
    packingGroup: null,
    specialProvisions: ['SP188', 'SP230', 'SP310', 'SP376', 'SP377'],
  },
  packed_with_equipment: {
    unNumber: 'UN3481',
    properShippingName: 'Lithium ion batteries packed with equipment',
    hazardClass: '9',
    packingGroup: null,
    specialProvisions: ['SP188', 'SP230', 'SP360', 'SP376', 'SP377'],
  },
  contained_in_equipment: {
    unNumber: 'UN3481',
    properShippingName: 'Lithium ion batteries contained in equipment',
    hazardClass: '9',
    packingGroup: null,
    specialProvisions: ['SP188', 'SP230', 'SP360', 'SP376', 'SP377'],
  },
};

/** Lithium-ion sub-chemistries that all map to the same UN classification. */
const LITHIUM_CHEMISTRIES: ReadonlySet<LogisticsChemistry> = new Set([
  'LiFePO4',
  'Li-ion NMC',
  'Li-ion NCA',
  'LTO',
]);

/**
 * Look up UN classification entry for a given chemistry and packing type.
 * Returns null if chemistry is unknown.
 */
export function getUnClassification(
  chemistry: LogisticsChemistry,
  packingType: LithiumPackingType = 'standalone'
): UnClassificationEntry | null {
  if (LITHIUM_CHEMISTRIES.has(chemistry)) {
    return LITHIUM_CLASSIFICATION[packingType];
  }
  return ACID_ALKALI_CLASSIFICATIONS[chemistry] ?? null;
}

// ===== Required Labels by Hazard Class =====

/** Regulatory labels required per hazard class and transport mode. */
export const REQUIRED_LABELS: Record<HazardClass, string[]> = {
  '8': [
    'Class 8 Corrosive label',
    'UN number marking',
    'Orientation arrows (if wet)',
  ],
  '9': [
    'Class 9 Miscellaneous label',
    'Lithium battery handling label',
    'UN number marking',
  ],
};

// ===== Required Documents by Transport Mode =====

/** Documentation required per transport mode. */
export const REQUIRED_DOCUMENTS: Record<TransportMode, string[]> = {
  sea: [
    'IMDG Dangerous Goods Declaration',
    'Container/Vehicle Packing Certificate',
    'Material Safety Data Sheet (MSDS)',
  ],
  road: [
    'ADR Transport Document',
    'Emergency Action Card',
    'Material Safety Data Sheet (MSDS)',
  ],
  air: [
    'Shipper\'s Declaration for Dangerous Goods (IATA DGR)',
    'Material Safety Data Sheet (MSDS)',
    'Packing instructions compliance certificate',
  ],
};

// ===== Transport Restrictions =====

/** General transport restriction notes by mode and hazard class. */
export const TRANSPORT_RESTRICTIONS: Record<HazardClass, Record<TransportMode, string>> = {
  '8': {
    sea: 'Class 8 corrosive — stow away from living quarters, segregation per IMDG 7.2.6',
    road: 'ADR Class 8 — placarding required for > 1000 kg aggregate',
    air: 'Class 8 corrosive cargo — permitted on cargo aircraft only (CAO). Not permitted on passenger aircraft above limited quantity thresholds',
  },
  '9': {
    sea: 'Class 9 lithium battery — IMDG SP 188/230 apply. Container must be fire-resistant or segregated',
    road: 'ADR Class 9 — tunnel restriction code E. Vehicle fire extinguisher required',
    air: 'IATA Section II: <= 100 Wh per cell / 2 packages per shipment. Section I for larger cells requires CAO only',
  },
};

// ===== Lithium Watt-Hour Thresholds =====

/** Watt-hour thresholds for lithium battery transport sections. */
export const LITHIUM_WH_THRESHOLDS = {
  /** Section II threshold (below = less restrictive packaging). */
  sectionIIMaxWh: 100,
  /** Section II cell-level threshold. */
  sectionIICellMaxWh: 20,
  /** Above Section II limits = Section I (full DG regulations). */
} as const;

// ===== Stacking Limits =====

/** Maximum stacking levels by chemistry (conservative defaults). */
export const STACKING_LIMITS: Record<LogisticsChemistry, number> = {
  VRLA: 3,
  VLA: 2,
  LiFePO4: 3,
  NiCd: 3,
  'Li-ion NMC': 2,
  'Li-ion NCA': 2,
  LTO: 3,
};

// ===== Container Specifications (ISO 668) =====

export const CONTAINER_SPECS: Record<ContainerType, ContainerSpec> = {
  '20ft': {
    type: '20ft',
    internalLengthMm: 5898,
    internalWidthMm: 2352,
    internalHeightMm: 2393,
    maxPayloadKg: 21770,
    tareWeightKg: 2230,
    internalVolumeM3: 33.2,
  },
  '40ft': {
    type: '40ft',
    internalLengthMm: 12032,
    internalWidthMm: 2352,
    internalHeightMm: 2393,
    maxPayloadKg: 26680,
    tareWeightKg: 3780,
    internalVolumeM3: 67.7,
  },
  '40ft_hc': {
    type: '40ft_hc',
    internalLengthMm: 12032,
    internalWidthMm: 2352,
    internalHeightMm: 2698,
    maxPayloadKg: 26460,
    tareWeightKg: 4000,
    internalVolumeM3: 76.3,
  },
};

// ===== Pallet Specifications =====

export const PALLET_SPECS: Record<PalletType, PalletSpec> = {
  EUR: {
    type: 'EUR',
    lengthMm: 1200,
    widthMm: 800,
    heightMm: 144,
    weightKg: 25,
    maxLoadKg: 1500,
  },
  US: {
    type: 'US',
    lengthMm: 1219,
    widthMm: 1016,
    heightMm: 150,
    weightKg: 22,
    maxLoadKg: 1134,
  },
};

// ===== Container Pallet Fit =====

/**
 * Maximum pallets that fit in a container (length × width layout).
 * Pre-calculated for common pallet/container combinations.
 * Based on pallet orientation that maximizes fit.
 */
export const PALLETS_PER_CONTAINER: Record<ContainerType, Record<PalletType, number>> = {
  '20ft': { EUR: 11, US: 10 },
  '40ft': { EUR: 23, US: 20 },
  '40ft_hc': { EUR: 23, US: 20 },
};

// ===== Ordered Container Types (smallest to largest) =====

export const CONTAINER_TYPES_ORDERED: ContainerType[] = ['20ft', '40ft', '40ft_hc'];

// ===== Helper: Build full HazmatClassification =====

/**
 * Build a complete HazmatClassification from the lookup data.
 * Combines UN entry with labels, documents, and transport restrictions.
 */
export function buildHazmatClassification(
  entry: UnClassificationEntry
): HazmatClassification {
  return {
    unNumber: entry.unNumber,
    properShippingName: entry.properShippingName,
    hazardClass: entry.hazardClass,
    packingGroup: entry.packingGroup,
    requiredLabels: REQUIRED_LABELS[entry.hazardClass],
    requiredDocuments: [
      ...REQUIRED_DOCUMENTS.sea,
      ...REQUIRED_DOCUMENTS.air.filter(
        (d) => !REQUIRED_DOCUMENTS.sea.includes(d)
      ),
    ],
    transportRestrictions: TRANSPORT_RESTRICTIONS[entry.hazardClass],
    specialProvisions: entry.specialProvisions,
  };
}
