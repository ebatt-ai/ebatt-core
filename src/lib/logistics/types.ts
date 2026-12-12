/**
 * Logistics Calculator Types (EBATT-042)
 *
 * All interfaces for hazmat classification, containerization,
 * and landed cost estimation.
 */

/** Transport mode for international battery shipping. */
export type TransportMode = 'sea' | 'road' | 'air';

/** Hazard class per UN Recommendations on Dangerous Goods. */
export type HazardClass = '8' | '9';

/** UN packing group (I = greatest danger, III = least). */
export type PackingGroup = 'I' | 'II' | 'III';

/** Standard ISO container types for sea freight. */
export type ContainerType = '20ft' | '40ft' | '40ft_hc';

/** Standard pallet types. */
export type PalletType = 'EUR' | 'US';

/**
 * Battery chemistry for logistics classification.
 * Extends the base BATTERY_CHEMISTRIES with sub-chemistries
 * that affect UN classification.
 */
export type LogisticsChemistry =
  | 'VRLA'
  | 'VLA'
  | 'LiFePO4'
  | 'NiCd'
  | 'Li-ion NMC'
  | 'Li-ion NCA'
  | 'LTO';

/** Whether lithium batteries are standalone or packed with equipment. */
export type LithiumPackingType = 'standalone' | 'packed_with_equipment' | 'contained_in_equipment';

/** Physical dimensions in millimeters. */
export interface BatteryDimensions {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

/** Input for hazmat classification. */
export interface HazmatInput {
  chemistry: LogisticsChemistry;
  packingType?: LithiumPackingType;
  wattHours?: number;
}

/** Result of hazmat classification. */
export interface HazmatClassification {
  unNumber: string;
  properShippingName: string;
  hazardClass: HazardClass;
  packingGroup: PackingGroup | null;
  requiredLabels: string[];
  requiredDocuments: string[];
  transportRestrictions: Record<TransportMode, string>;
  specialProvisions: string[];
}

/** Container physical specifications. */
export interface ContainerSpec {
  type: ContainerType;
  internalLengthMm: number;
  internalWidthMm: number;
  internalHeightMm: number;
  maxPayloadKg: number;
  tareWeightKg: number;
  internalVolumeM3: number;
}

/** Pallet physical specifications. */
export interface PalletSpec {
  type: PalletType;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg: number;
  maxLoadKg: number;
}

/** Input for containerization calculation. */
export interface ContainerizationInput {
  batteryDimensions: BatteryDimensions;
  batteryWeightKg: number;
  quantity: number;
  containerType?: ContainerType;
  palletType?: PalletType;
  maxStackingLevels?: number;
}

/** Result of containerization calculation. */
export interface ContainerLoadResult {
  containerType: ContainerType;
  batteriesPerPallet: number;
  stackingLevels: number;
  palletsRequired: number;
  containersRequired: number;
  totalBatteriesLoaded: number;
  volumeUtilizationPercent: number;
  weightUtilizationPercent: number;
  palletsPerContainer: number;
  wastedCapacity: number;
}

// ===== Landed Cost Types (Sprint 3) =====

/** Input for landed cost estimation. */
export interface LandedCostInput {
  /** Base ocean/air freight cost in USD. Omitted = not estimated (never 0). */
  baseFreightUsd?: number;
  /** CIF value in USD — the anchor when the caller states a CIF figure. One of this or goodsValueUsd. */
  cifValueUsd?: number;
  /** Goods value in USD — the anchor when the value comes from an accepted quote reply. */
  goodsValueUsd?: number;
  /**
   * Optional provenance note appended to the Goods Value description (e.g. 'priced FOB').
   * Engine-only: the route's Zod schema never carries it.
   */
  goodsValueNote?: string;
  /** ISO 3166-1 alpha-2 origin country code (e.g. 'CN'). */
  originCountry: string;
  /** ISO 3166-1 alpha-2 destination country code (e.g. 'US'). */
  destinationCountry: string;
  /** Battery chemistry for HS code lookup. */
  chemistry: LogisticsChemistry;
  /** Number of shipping containers. */
  containerCount: number;
  /** Hazmat class for surcharge calculation. */
  hazmatClass: HazardClass;
}

/** Single line item in a landed cost breakdown. */
export interface LandedCostLineItem {
  /** Cost component name. */
  component: string;
  /** Amount in USD; null means not estimated — the description says why. */
  amount: number | null;
  /** Human-readable description. */
  description: string;
}

/** Full landed cost breakdown. */
export interface LandedCostBreakdown {
  /** Itemized cost components. */
  lineItems: LandedCostLineItem[];
  /** Sum of every line; null when at least one line is not estimated. */
  totalLandedCostUsd: number | null;
  /** Sum of the estimated lines; always a number. */
  estimatedSubtotalUsd: number;
  /** True when every line has an amount. */
  estimateComplete: boolean;
  /** Components with no amount, in line order. Empty when estimateComplete. */
  notEstimated: string[];
  /** Currency code. */
  currency: 'USD';
  /** HS code used for duty lookup. */
  hsCode: string;
  /** Import duty rate applied (%). */
  dutyRatePercent: number;
  /** VAT/GST rate applied (%). */
  taxRatePercent: number;
  /** Accuracy disclaimer. */
  disclaimer: string;
}

/** Combined result from all three logistics engines. */
export interface LogisticsResult {
  /** Hazmat classification result. */
  hazmat: HazmatClassification;
  /** Containerization result. */
  containerization: ContainerLoadResult;
  /** Landed cost breakdown (only when freight/destination provided). */
  landedCost?: LandedCostBreakdown;
}
