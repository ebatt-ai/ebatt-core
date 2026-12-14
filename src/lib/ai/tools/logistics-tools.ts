/**
 * AI tool definitions for shipping logistics calculations.
 * Factory pattern: createLogisticsTools(env) returns tool set.
 *
 * Covers hazmat classification (IMDG/ADR/IATA DGR), containerization
 * (ISO 668), and optional MFN landed cost estimation.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { calculateLogistics } from '@/lib/logistics/logistics-calculator';

const LOGISTICS_CHEMISTRIES = [
  'VRLA', 'VLA', 'LiFePO4', 'NiCd',
  'Li-ion NMC', 'Li-ion NCA', 'LTO',
] as const;

const LITHIUM_PACKING_TYPES = [
  'standalone', 'packed_with_equipment', 'contained_in_equipment',
] as const;

const TRANSPORT_MODES = ['sea', 'road', 'air'] as const;
const CONTAINER_TYPES = ['20ft', '40ft', '40ft_hc'] as const;
const PALLET_TYPES = ['EUR', 'US'] as const;

/**
 * Create logistics tools with injected env bindings.
 */
export function createLogisticsTools(_env: AIEnv) {
  return {
    calculateShippingLogistics: tool({
      description:
        'Calculate shipping logistics for a battery shipment. Returns hazmat classification (UN number, hazard class, packing group, required labels and documents), containerization (container count, pallet layout, volume/weight utilization), and optionally a landed cost breakdown when origin/destination countries and freight values are provided. Use when users ask about shipping batteries, hazmat requirements, container packing, or import/export costs.',
      inputSchema: z.object({
        chemistry: z
          .enum(LOGISTICS_CHEMISTRIES)
          .describe('Battery chemistry type'),
        batteryDimensions: z.object({
          lengthMm: z.number().describe('Battery length in mm'),
          widthMm: z.number().describe('Battery width in mm'),
          heightMm: z.number().describe('Battery height in mm'),
        }).describe('Physical dimensions of a single battery'),
        batteryWeightKg: z
          .number()
          
          .describe('Weight of a single battery in kg'),
        quantity: z
          .number()
          .int()
          .describe('Number of batteries to ship'),
        packingType: z
          .enum(LITHIUM_PACKING_TYPES)
          .optional()
          .describe('Lithium battery packing type (only for lithium chemistries)'),
        wattHours: z
          .number()
          
          .optional()
          .describe('Watt-hours per battery (for lithium section classification)'),
        transportMode: z
          .enum(TRANSPORT_MODES)
          .default('sea')
          .describe('Transport mode: sea, road, or air'),
        containerType: z
          .enum(CONTAINER_TYPES)
          .optional()
          .describe('Preferred container type (auto-selected if omitted)'),
        palletType: z
          .enum(PALLET_TYPES)
          .default('EUR')
          .describe('Pallet type: EUR (1200x800mm) or US (1219x1016mm)'),
        originCountry: z
          .string()
          .length(2)
          .optional()
          .describe('ISO 3166-1 alpha-2 origin country code (e.g. CN)'),
        destinationCountry: z
          .string()
          .length(2)
          .optional()
          .describe(
            'ISO 3166-1 alpha-2 destination code (e.g. US). Use EU for an EU destination (a member-state code gets the EU duty but no VAT); GB and UK both mean the United Kingdom; any other country has no rates, so report them as not available.',
          ),
        baseFreightUsd: z
          .number()
          
          .optional()
          .describe('Base freight cost in USD'),
        cifValueUsd: z
          .number()
          
          .optional()
          .describe('CIF (Cost, Insurance, Freight) value in USD'),
      }),
      execute: async (params) => {
        try {
          const result = calculateLogistics(params);
          return {
            ...result,
            inputSummary: {
              chemistry: params.chemistry,
              batteryWeightKg: params.batteryWeightKg,
              quantity: params.quantity,
              batteryDimensions: params.batteryDimensions,
              transportMode: params.transportMode ?? 'sea',
              originCountry: params.originCountry,
              destinationCountry: params.destinationCountry,
            },
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Logistics calculation failed' };
        }
      },
    }),
  };
}
