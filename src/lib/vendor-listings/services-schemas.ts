/**
 * Zod schemas for vendor_services create/update/filter inputs (EBATT-228a Sprint 3).
 * Imports PRICE_CURRENCIES + certificationsSchema verbatim from src/lib/quotes/schemas.ts.
 * Cross-field rule: pricing_model='quote_required' requires price_amount === null.
 */
import { z } from "zod";
import { PRICE_CURRENCIES, certificationsSchema } from "@/lib/quotes/schemas";

const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, "country_code must be 2-letter uppercase ISO 3166-1 alpha-2");

const serviceAreaSchema = z.object({
  country_code: countryCodeSchema,
  region_codes: z.array(z.string()).optional(),
  radius_km: z.number().positive().optional(),
});

const serviceTypeSchema = z.enum([
  "design",
  "installation",
  "commissioning",
  "maintenance",
  "warranty",
]);

const pricingModelSchema = z.enum(["hourly", "fixed", "per_kw", "quote_required"]);

const baseServiceFields = {
  service_type: serviceTypeSchema,
  description: z.string().max(500).nullish(),
  pricing_model: pricingModelSchema,
  price_amount: z.number().positive().nullish(),
  price_currency: z.enum(PRICE_CURRENCIES).default("AUD"),
  country_code: countryCodeSchema.nullish(),
  region_code: z.string().max(100).nullish(),
  service_area_json: serviceAreaSchema,
  certifications_json: certificationsSchema.nullish(),
  min_system_size_kw: z.number().positive().nullish(),
  max_system_size_kw: z.number().positive().nullish(),
  response_time_hours: z.number().int().nonnegative().nullish(),
};

export const vendorServiceCreateSchema = z
  .object(baseServiceFields)
  .refine(
    (data) => !(data.pricing_model === "quote_required" && data.price_amount != null),
    {
      message: "price_amount must be null when pricing_model='quote_required'",
      path: ["price_amount"],
    },
  );

export const vendorServiceUpdateSchema = z
  .object({
    ...baseServiceFields,
    rejection_reason: z.string().max(500).nullish(),
    status: z.enum(["pending", "active", "rejected"]).optional(),
  })
  .partial()
  .refine(
    (data) => !(data.pricing_model === "quote_required" && data.price_amount != null),
    {
      message: "price_amount must be null when pricing_model='quote_required'",
      path: ["price_amount"],
    },
  );

export const vendorServiceFilterSchema = z.object({
  countryCode: z.string().nullish(),
  regionCode: z.string().nullish(),
  serviceType: serviceTypeSchema.optional(),
  status: z.enum(["pending", "active", "rejected"]).optional(),
  availableOnly: z.boolean().optional(),
  limit: z.number().int().positive().max(200).optional(),
  offset: z.number().int().nonnegative().optional(),
});

export type VendorServiceCreateInput = z.infer<typeof vendorServiceCreateSchema>;
export type VendorServiceUpdateInput = z.infer<typeof vendorServiceUpdateSchema>;
