/**
 * Zod validation schemas for the Quote Request Engine (EBATT-040).
 * Used by API routes for request validation and response typing.
 */
import { z } from "zod";
import { VENDOR_UPLOAD_DOC_TYPES } from "./vendor-documents";
import { IEEE485_PREMISE_SHAPE } from "./sizing-premises";

// --- Enum constants ---

export const DELIVERY_REGIONS = [
  "north_america",
  "europe",
  "asia_pacific",
  "middle_east",
  "latin_america",
  "africa",
] as const;
export type DeliveryRegion = (typeof DELIVERY_REGIONS)[number];

export const QUOTE_CHEMISTRIES = [
  "VRLA",
  "LiFePO4",
  "NiCd",
  "VLA",
  "any",
] as const;
export type QuoteChemistry = (typeof QUOTE_CHEMISTRIES)[number];

export const BATTERY_CHEMISTRIES_STRICT = [
  "VRLA",
  "LiFePO4",
  "NiCd",
  "VLA",
] as const;

export const QUOTE_SOURCE_TYPES = [
  "ieee485_calculator",
  "h2_venting_calculator",
  "hybrid_calculator",
  "ai_design",
  "manual",
  "dcsc_configurator", // NEW (EBATT-336): DC System Configurator RFQ source
  "equipment_rack", // EBATT-666: equipment rack RFQ source (src/lib/quotes/equipment-rfq.ts)
] as const;
export type QuoteSourceType = (typeof QUOTE_SOURCE_TYPES)[number];

// --- Vendor taxonomy (EBATT-325 / P15) ---
export const VENDOR_TYPES = ["battery", "dc_system", "both"] as const;
export type VendorType = (typeof VENDOR_TYPES)[number];

export const QUOTE_STATUSES = [
  "draft",
  "submitted",
  "sent",
  "responses_received",
  "completed",
  "expired",
  "cancelled",
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_URGENCIES = ["urgent", "standard", "flexible"] as const;
export type QuoteUrgency = (typeof QUOTE_URGENCIES)[number];

export const MANUFACTURER_PROFILE_STATUSES = [
  "pending",
  "active",
  "suspended",
] as const;

export const MANUFACTURER_USER_ROLES = [
  "sales_rep",
  "admin",
  "viewer",
] as const;

export const MANUFACTURER_ACCOUNT_STATUSES = [
  "active",
  "suspended",
  "deleted",
] as const;

export const QUOTE_RESPONSE_STATUSES = [
  "submitted",
  "under_review",
  "accepted",
  "rejected",
  "withdrawn",
  "expired",
] as const;

export const QUOTE_MANUFACTURER_STATUSES = [
  "pending",
  "sent",
  "viewed",
  "responded",
  "declined",
  "expired",
] as const;

// --- JSON column schemas ---

export const regionsServedSchema = z.array(z.enum(DELIVERY_REGIONS));

export const chemistriesOfferedSchema = z.array(
  z.enum(BATTERY_CHEMISTRIES_STRICT),
);

export const voltageRangesSchema = z.array(z.number().int().positive());

export const certificationsSchema = z.array(z.string());

export const designConstraintsSchema = z.object({
  spatial: z.record(z.string(), z.unknown()).optional(),
  environmental: z.record(z.string(), z.unknown()).optional(),
  seismic: z.record(z.string(), z.unknown()).optional(),
});

export const batterySnapshotSchema = z.object({
  id: z.number().optional(),
  modelName: z.string(),
  manufacturer: z.string(),
  chemistry: z.string(),
  nominalVoltage: z.number(),
  nominalCapacityAh: z.number(),
  weightKg: z.number().optional(),
  dimensions: z
    .object({
      lengthMm: z.number(),
      widthMm: z.number(),
      heightMm: z.number(),
    })
    .optional(),
  designLifeYears: z.number().optional(),
  snapshotTimestamp: z.number(),
});

export type BatterySnapshot = z.infer<typeof batterySnapshotSchema>;

// --- Source data discriminated union (spec Section 4.1) ---
// The generateQuoteRequest tool parses sourceData with this schema; POST /api/v1/quotes
// does not check sizing premises until EBATT-766 Sprint 4 (sizing-premises.ts).

export const sourceDataSchema = z.discriminatedUnion("calculationType", [
  z.object({
    calculationType: z.literal("ieee485"),
    systemVoltage: z.number(),
    requiredCapacityAh: z.number().optional(),
    cellsPerString: z.number().optional(),
    chemistry: z.string(),
    temperatureFactor: z.number(),
    agingFactor: z.number(),
    designMarginFactor: z.number(),
    // EBATT-766 (#725, ruling J1): loadProfile, durationMinutes, endVoltagePerCell and
    // temperatureC are REQUIRED and typed (sizing-premises.ts). BUG-FIX-48 added them optional.
    ...IEEE485_PREMISE_SHAPE,
    designLifeYears: z.number().int().positive().optional(),
    applicationType: z.string().max(100).optional(),
    selectedBattery: z
      .object({
        id: z.number(),
        modelName: z.string(),
        manufacturer: z.string(),
      })
      .optional(),
  }),
  z.object({
    calculationType: z.literal("h2_venting"),
    roomVolume: z.number(),
    batteryChemistry: z.string(),
    chargingCurrent: z.number(),
    ventilationRequirement: z.number(),
    safetyDistance: z.number(),
  }),
  z.object({
    calculationType: z.literal("hybrid_calculator"),
    topologyId: z.number().int().min(1).max(4),
    topologyName: z.string(),
    systemVoltage: z.number(),
    batteryCapacityKwh: z.number(),
    estimatedAnnualCycles: z.number(),
    averageDOD: z.number(),
    pvCapacityKw: z.number().optional(),
    generatorCapacityKw: z.number().optional(),
    simulationId: z.string(),
    simulationSummary: z.record(z.string(), z.unknown()),
  }),
  z.object({
    calculationType: z.literal("ai_design"),
    conversationSummary: z.string(),
    extractedRequirements: z.record(z.string(), z.unknown()),
  }),
  z.object({
    calculationType: z.literal("manual"),
  }),
]);

export type SourceData = z.infer<typeof sourceDataSchema>;

// --- Manufacturer profile schemas ---

export const createManufacturerProfileSchema = z.object({
  manufacturerId: z.number().int().positive(),
  regionsServed: regionsServedSchema.default([]),
  chemistriesOffered: chemistriesOfferedSchema.default([]),
  minOrderValueUsd: z.number().int().positive().nullable().optional(),
  typicalLeadTimeDays: z.number().int().positive().nullable().optional(),
  acceptsRfq: z.boolean().default(true),
  maxCapacityAh: z.number().positive().nullable().optional(),
  minCapacityAh: z.number().positive().nullable().optional(),
  voltageRanges: voltageRangesSchema.default([]),
  certifications: certificationsSchema.default([]),
  notes: z.string().max(2000).nullable().optional(),
});

export type CreateManufacturerProfile = z.infer<
  typeof createManufacturerProfileSchema
>;

export const updateManufacturerProfileSchema = createManufacturerProfileSchema
  .partial()
  .omit({ manufacturerId: true })
  .extend({ vendorType: z.enum(VENDOR_TYPES).optional() });

export type UpdateManufacturerProfile = z.infer<
  typeof updateManufacturerProfileSchema
>;

// --- Manufacturer user schemas ---

export const createManufacturerUserSchema = z.object({
  manufacturerId: z.number().int().positive(),
  email: z.string().email().max(255),
  firstName: z.string().max(100).nullable().optional(),
  lastName: z.string().max(100).nullable().optional(),
  role: z.enum(MANUFACTURER_USER_ROLES).default("sales_rep"),
});

export type CreateManufacturerUser = z.infer<
  typeof createManufacturerUserSchema
>;

// --- Quote request schemas ---

export const createQuoteRequestSchema = z.object({
  title: z.string().min(1).max(200),
  sourceType: z.enum(QUOTE_SOURCE_TYPES),
  sourceDataJson: z.string().nullable().optional(),
  chemistry: z.enum(QUOTE_CHEMISTRIES).nullable().optional(),
  systemVoltage: z.number().int().positive().nullable().optional(),
  minCapacityAh: z.number().positive().nullable().optional(),
  quantity: z.number().int().positive().default(1),
  cellsPerString: z.number().int().positive().nullable().optional(),
  applicationType: z.string().max(100).nullable().optional(),
  deliveryRegion: z.enum(DELIVERY_REGIONS).nullable().optional(),
  deliveryCountry: z.string().max(100).nullable().optional(),
  deliveryCity: z.string().max(100).nullable().optional(),
  requiredByDate: z.string().max(20).nullable().optional(),
  urgency: z.enum(QUOTE_URGENCIES).default("standard"),
  requirementsText: z.string().max(5000).nullable().optional(),
  designConstraintsJson: z.string().nullable().optional(),
  // EBATT-213: optional attachment to a ProjectContext. When present, the
  // quote is surfaced on /projects/{id}; when null/absent it stays on /quotes.
  projectId: z.string().uuid().nullable().optional(),
  // EBATT-679: dc_systems.id of a published standard system. The server resolves the row and
  // stores its own version; a client-sent version is stripped by z.object, never read.
  standardSystemId: z.number().int().positive().nullable().optional(),
});

export type CreateQuoteRequest = z.infer<typeof createQuoteRequestSchema>;

export const updateQuoteRequestSchema = createQuoteRequestSchema
  .partial()
  .omit({ sourceType: true, sourceDataJson: true, standardSystemId: true });

export type UpdateQuoteRequest = z.infer<typeof updateQuoteRequestSchema>;

export const quoteListQuerySchema = z.object({
  status: z.enum(QUOTE_STATUSES).optional(),
  // EBATT-334 Sprint 4: narrow the list to one linked project.
  projectId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type QuoteListQuery = z.infer<typeof quoteListQuerySchema>;

// --- Quote response schemas (EBATT-805 Sprint 2: moved to ./response-schemas) ---

export { PRICE_CURRENCIES, createQuoteResponseSchema } from "./response-schemas";
export type { PriceCurrency, CreateQuoteResponse } from "./response-schemas";

// --- Admin schemas ---

export const adminManufacturerListQuerySchema = z.object({
  status: z.enum(MANUFACTURER_PROFILE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type AdminManufacturerListQuery = z.infer<
  typeof adminManufacturerListQuerySchema
>;

export const adminQuoteListQuerySchema = z.object({
  status: z.enum(QUOTE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type AdminQuoteListQuery = z.infer<typeof adminQuoteListQuerySchema>;

export const adminCreateManufacturerSchema = z.object({
  manufacturerId: z.number().int().positive(),
  email: z.string().email().max(255),
  firstName: z.string().max(100).nullable().optional(),
  lastName: z.string().max(100).nullable().optional(),
  regionsServed: regionsServedSchema.default([]),
  chemistriesOffered: chemistriesOfferedSchema.default([]),
  notes: z.string().max(2000).nullable().optional(),
});

export type AdminCreateManufacturer = z.infer<
  typeof adminCreateManufacturerSchema
>;

export const updateProfileStatusSchema = z.object({
  profileStatus: z.enum(MANUFACTURER_PROFILE_STATUSES),
});

export type UpdateProfileStatus = z.infer<typeof updateProfileStatusSchema>;

// Admin combined update (EBATT-325 / P15): profileStatus and/or vendorType,
// at least one required. Consumed by the Sprint 4 admin route; exercised now
// by the Sprint 1 unit tests.
export const adminUpdateManufacturerSchema = z
  .object({
    profileStatus: z.enum(MANUFACTURER_PROFILE_STATUSES).optional(),
    vendorType: z.enum(VENDOR_TYPES).optional(),
  })
  .refine((d) => d.profileStatus !== undefined || d.vendorType !== undefined, {
    message: "At least one of profileStatus or vendorType is required",
  });

export type AdminUpdateManufacturer = z.infer<
  typeof adminUpdateManufacturerSchema
>;

// --- Manufacturer auth schemas ---

export const manufacturerLoginSchema = z.object({
  email: z.string().email().max(255),
});

export type ManufacturerLogin = z.infer<typeof manufacturerLoginSchema>;

// --- Decline schema ---

export const declineRfqSchema = z.object({
  reason: z.string().max(1000).optional(),
});

export type DeclineRfq = z.infer<typeof declineRfqSchema>;

// --- Manufacturer registration schema (EBATT-041) ---

export const manufacturerRegistrationSchema = z.object({
  companyName: z.string().min(1).max(200),
  country: z.string().min(1).max(100),
  websiteUrl: z.string().url().max(500).optional().or(z.literal("")),
  email: z.string().email().max(255),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  chemistriesOffered: chemistriesOfferedSchema.default([]),
  regionsServed: regionsServedSchema.default([]),
});

export type ManufacturerRegistration = z.infer<
  typeof manufacturerRegistrationSchema
>;

export const adminRejectRegistrationSchema = z.object({
  reason: z.string().max(2000).optional(),
});

export type AdminRejectRegistration = z.infer<
  typeof adminRejectRegistrationSchema
>;

// --- Quote acceptance schema (EBATT-047 Phase 2) ---

export const acceptQuoteRequestSchema = z.object({
  responseId: z.string().min(1, "responseId is required"),
});

// --- Vendor document upload category (EBATT-334 Sprint 1) ---
// Single source of truth for the curated vendor DocType list lives in
// vendor-documents.ts; re-used here as the Zod enum for the Sprint-2 route.
// One-way import (vendor-documents.ts does not import schemas.ts) — no cycle.

export const vendorDocumentCategorySchema = z.enum(VENDOR_UPLOAD_DOC_TYPES);
export type VendorDocumentCategory = z.infer<
  typeof vendorDocumentCategorySchema
>;
