/**
 * Zod validation schemas for manufacturer quote replies (EBATT-040).
 * Extracted from ./schemas in EBATT-805 Sprint 2 so the reply write schema can
 * require an Incoterm and an origin country without growing schemas.ts.
 * Used by the respond route for request validation and response typing.
 */
import { z } from "zod";
import { INCOTERMS, ORIGIN_COUNTRY_PATTERN } from "./incoterms";

export const PRICE_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "CNY",
  "AUD",
  "NZD",
] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

export const createQuoteResponseSchema = z.object({
  offeredModelName: z.string().min(1).max(200),
  offeredChemistry: z.string().min(1).max(50),
  offeredCapacityAh: z.number().positive(),
  offeredVoltage: z.number().positive(),
  unitPriceAmount: z.number().positive(),
  unitPriceCurrency: z.enum(PRICE_CURRENCIES).default("USD"),
  quantityOffered: z.number().int().positive(),
  leadTimeDays: z.number().int().positive(),
  shippingCostAmount: z.number().min(0).nullable().optional(),
  shippingCostCurrency: z.enum(PRICE_CURRENCIES).nullable().optional(),
  shippingMethod: z.string().max(200).nullable().optional(),
  incoterm: z.enum(INCOTERMS),
  originCountry: z
    .string()
    .regex(ORIGIN_COUNTRY_PATTERN, "ISO 3166-1 alpha-2, upper case"),
  warrantyYears: z.number().int().min(0).nullable().optional(),
  warrantyTerms: z.string().max(2000).nullable().optional(),
  paymentTerms: z.string().max(1000).nullable().optional(),
  validUntil: z.number().int().positive().nullable().optional(),
  conditionsText: z.string().max(5000).nullable().optional(),
  meetsSpec: z.boolean().nullable().optional(),
  complianceNotes: z.string().max(2000).nullable().optional(),
  batteryId: z.number().int().positive().nullable().optional(),
  batterySnapshotJson: z.string().optional(),
});

export type CreateQuoteResponse = z.infer<typeof createQuoteResponseSchema>;
