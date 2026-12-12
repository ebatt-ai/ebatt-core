/**
 * Zod validation schemas for Logistics Calculator (EBATT-042).
 * Used by API routes for request validation.
 */
import { z } from 'zod';

import { QUOTE_CURRENCIES } from './fx-rates';

export const LOGISTICS_CHEMISTRIES = [
  'VRLA', 'VLA', 'LiFePO4', 'NiCd',
  'Li-ion NMC', 'Li-ion NCA', 'LTO',
] as const;

export const TRANSPORT_MODES = ['sea', 'road', 'air'] as const;

export const CONTAINER_TYPES = ['20ft', '40ft', '40ft_hc'] as const;

export const PALLET_TYPES = ['EUR', 'US'] as const;

export const LITHIUM_PACKING_TYPES = [
  'standalone', 'packed_with_equipment', 'contained_in_equipment',
] as const;

/** Zod schema for logistics calculation input. */
export const logisticsCalculationInputSchema = z.object({
  /** Battery chemistry. */
  chemistry: z.enum(LOGISTICS_CHEMISTRIES),
  /** Battery dimensions in mm. */
  batteryDimensions: z.object({
    lengthMm: z.number().positive(),
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
  }),
  /** Single battery weight in kg. */
  batteryWeightKg: z.number().positive(),
  /** Number of batteries to ship. */
  quantity: z.number().int().min(1).max(10000),
  /** Lithium packing type (only relevant for lithium chemistries). */
  packingType: z.enum(LITHIUM_PACKING_TYPES).optional(),
  /** Watt-hours per cell/battery (for lithium section classification). */
  wattHours: z.number().positive().optional(),
  /** Preferred container type (auto-selected if omitted). */
  containerType: z.enum(CONTAINER_TYPES).optional(),
  /** Pallet type (defaults to EUR). */
  palletType: z.enum(PALLET_TYPES).default('EUR'),
  /** Transport mode. */
  transportMode: z.enum(TRANSPORT_MODES).default('sea'),
});

export type LogisticsCalculationInput = z.infer<typeof logisticsCalculationInputSchema>;

/** Focused schema for POST /api/v1/logistics/classify. */
export const hazmatClassifyInputSchema = z.object({
  chemistry: z.enum(LOGISTICS_CHEMISTRIES),
  packingType: z.enum(LITHIUM_PACKING_TYPES).optional(),
  wattHours: z.number().positive().optional(),
  transportMode: z.enum(TRANSPORT_MODES).optional(),
});

export type HazmatClassifyInput = z.infer<typeof hazmatClassifyInputSchema>;

/** Focused schema for POST /api/v1/logistics/containerize. */
export const containerizeInputSchema = z.object({
  chemistry: z.enum(LOGISTICS_CHEMISTRIES),
  batteryDimensions: z.object({
    lengthMm: z.number().positive(),
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
  }),
  batteryWeightKg: z.number().positive(),
  quantity: z.number().int().min(1).max(10000),
  containerType: z.enum(CONTAINER_TYPES).optional(),
  palletType: z.enum(PALLET_TYPES).default('EUR'),
  maxStackingLevels: z.number().int().min(1).max(10).optional(),
});

export type ContainerizeInput = z.infer<typeof containerizeInputSchema>;

/** Focused schema for POST /api/v1/logistics/calculate (full pipeline). */
export const logisticsCalculateInputSchema = logisticsCalculationInputSchema.extend({
  /** ISO 3166-1 alpha-2 origin country code (e.g. 'CN'). */
  originCountry: z.string().length(2).optional(),
  /** ISO 3166-1 alpha-2 destination country code (e.g. 'US'). */
  destinationCountry: z.string().length(2).optional(),
  /** Base ocean/air freight cost in USD. */
  baseFreightUsd: z.number().nonnegative().optional(),
  /** Cost, Insurance, Freight value in USD. */
  cifValueUsd: z.number().positive().optional(),
  /** Goods value in USD from an accepted quote reply. One of this or cifValueUsd, never both. */
  goodsValueUsd: z.number().positive().optional(),
  /** Goods value expressed in a quote currency; converted to USD at the dated ECB rate. */
  goodsValueAmount: z.number().positive().optional(),
  /** Currency of goodsValueAmount (one of the six quote currencies). */
  goodsValueCurrency: z.enum(QUOTE_CURRENCIES).optional(),
}).refine((data) => !(data.cifValueUsd != null && data.goodsValueUsd != null), {
  message: 'Supply either cifValueUsd or goodsValueUsd, not both',
  path: ['goodsValueUsd'],
}).refine(
  (data) =>
    !(data.goodsValueAmount != null && (data.cifValueUsd != null || data.goodsValueUsd != null)),
  {
    message: 'Supply goodsValueAmount or a USD anchor, not both',
    path: ['goodsValueAmount'],
  },
).refine((data) => data.goodsValueAmount == null || data.goodsValueCurrency != null, {
  message: 'goodsValueCurrency is required with goodsValueAmount',
  path: ['goodsValueCurrency'],
}).refine((data) => data.goodsValueCurrency == null || data.goodsValueAmount != null, {
  message: 'goodsValueCurrency requires goodsValueAmount',
  path: ['goodsValueCurrency'],
});

export type LogisticsCalculateInput = z.infer<typeof logisticsCalculateInputSchema>;
