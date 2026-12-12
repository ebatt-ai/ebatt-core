/**
 * Zod schemas for vendor_listings create/update/filter inputs (EBATT-228a Sprint 2).
 * Imports PRICE_CURRENCIES + certificationsSchema verbatim from src/lib/quotes/schemas.ts.
 * specifications_json is a discriminated union by category (4 categories per spec §11 #3).
 */
import { z } from "zod";
import { PRICE_CURRENCIES, certificationsSchema } from "@/lib/quotes/schemas";

const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, "country_code must be 2-letter uppercase ISO 3166-1 alpha-2");

const batterySpecsSchema = z.object({
  category: z.literal("battery"),
  chemistry: z.string(),
  capacity_kwh: z.number().positive(),
  voltage: z.number().positive(),
  cycle_life: z.number().int().positive(),
});

const solarPvSpecsSchema = z.object({
  category: z.literal("solar_pv"),
  wattage: z.number().positive(),
  efficiency: z.number().positive(),
  dimensions: z.string(),
});

const inverterSpecsSchema = z.object({
  category: z.literal("inverter"),
  power_kw: z.number().positive(),
  type: z.string(),
  voltage_range: z.string(),
});

const generatorSpecsSchema = z.object({
  category: z.literal("generator"),
  fuel_type: z.string(),
  power_kw: z.number().positive(),
  fuel_consumption_lph: z.number().positive(),
});

export const specificationsSchema = z.discriminatedUnion("category", [
  batterySpecsSchema,
  solarPvSpecsSchema,
  inverterSpecsSchema,
  generatorSpecsSchema,
]);

export const vendorListingCreateSchema = z.object({
  category: z.enum(["solar_pv", "battery", "inverter", "generator"]),
  product_name: z.string().min(1).max(200),
  brand: z.string().max(100).nullish(),
  model: z.string().max(100).nullish(),
  specifications_json: specificationsSchema,
  price_amount: z.number().positive().nullish(),
  price_currency: z.enum(PRICE_CURRENCIES).default("AUD"),
  price_type: z.enum(["unit", "per_kwh", "per_kw"]).default("unit"),
  moq: z.number().int().positive().default(1),
  lead_time_days: z.number().int().nonnegative().nullish(),
  warranty_years: z.number().int().nonnegative().nullish(),
  country_code: countryCodeSchema.nullish(),
  region_code: z.string().max(100).nullish(),
  service_area_json: z.string().nullish(),
  certifications_json: certificationsSchema.nullish(),
  expires_at: z.number().int().positive().nullish(),
});

export const vendorListingUpdateSchema = vendorListingCreateSchema.partial().extend({
  status: z.enum(["pending", "active", "rejected"]).optional(),
});

export const vendorListingFilterSchema = z.object({
  countryCode: z.string().nullish(),
  regionCode: z.string().nullish(),
  category: z.enum(["solar_pv", "battery", "inverter", "generator"]).optional(),
  status: z.enum(["pending", "active", "rejected"]).optional(),
  availableOnly: z.boolean().optional(),
  limit: z.number().int().positive().max(200).optional(),
  offset: z.number().int().nonnegative().optional(),
});

export type VendorListingCreateInput = z.infer<typeof vendorListingCreateSchema>;
export type VendorListingUpdateInput = z.infer<typeof vendorListingUpdateSchema>;
