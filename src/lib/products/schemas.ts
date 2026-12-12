/** GET /api/v1/products query, the {id} path parameter and the POST /api/v1/offers body (EBATT-687, EBATT-689). */
import { z } from "zod";
import { INCOTERMS, ORIGIN_COUNTRY_PATTERN } from "@/lib/quotes/incoterms";
import { OFFER_CURRENCIES, OFFER_VISIBILITIES, PRICE_BASES } from "./offer-types";
import { PRODUCT_CATEGORIES } from "./types";

export const PRODUCT_LIST_DEFAULT_LIMIT = 100;
export const PRODUCT_LIST_MAX_LIMIT = 200;
const PRODUCT_ID_MAX_CHARS = 200;

export const listProductsQuerySchema = z.object({
  category: z.enum(PRODUCT_CATEGORIES).optional(),
  limit: z.coerce.number().int().min(1).max(PRODUCT_LIST_MAX_LIMIT).default(PRODUCT_LIST_DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Registry ids are prd_<table>_<source id>; source ids use letters, digits, '-', '_' and '.'. */
export const productIdSchema = z.string().trim().min(1).max(PRODUCT_ID_MAX_CHARS).regex(/^[A-Za-z0-9_.-]+$/);

const OFFER_TEXT_MAX_CHARS = 100;
const OFFER_NAME_MAX_CHARS = 200;
/** 10^12 minor units: far above any listing price, below Number.MAX_SAFE_INTEGER. */
const OFFER_PRICE_MINOR_MAX = 1_000_000_000_000;
const OFFER_MOQ_MAX = 1_000_000;
const OFFER_LEAD_TIME_MAX_DAYS = 3650;
const OFFER_TERRITORIES_MAX = 50;
const isoDateTime = z.string().datetime();

const text = z.string().trim().min(1).max(OFFER_TEXT_MAX_CHARS);

export const offerProductSchema = z.union([
  z.object({ id: productIdSchema }).strict(),
  z.object({
    brand: text, modelNumber: text, category: z.enum(PRODUCT_CATEGORIES),
    name: z.string().trim().min(1).max(OFFER_NAME_MAX_CHARS),
  }).strict(),
]);

const territorySchema = z.object({
  country: z.string().regex(/^[A-Z]{2}$/),
  region: text.nullish().transform((v) => v ?? null),
}).strict();

export const offerInputSchema = z.object({
  product: offerProductSchema,
  ownSku: text.nullish(),
  priceMinor: z.number().int().min(0).max(OFFER_PRICE_MINOR_MAX).nullish(),
  currency: z.enum(OFFER_CURRENCIES),
  priceBasis: z.enum(PRICE_BASES).default("unit"),
  moq: z.number().int().min(1).max(OFFER_MOQ_MAX).default(1),
  validFrom: isoDateTime.nullish(),
  validUntil: isoDateTime.nullish(),
  stockQty: z.number().int().min(0).nullish(),
  stockAsOf: isoDateTime.nullish(),
  leadTimeDays: z.number().int().min(0).max(OFFER_LEAD_TIME_MAX_DAYS).nullish(),
  territories: z.array(territorySchema).max(OFFER_TERRITORIES_MAX).nullish(),
  visibility: z.enum(OFFER_VISIBILITIES).default("public"),
  // EBATT-805 (K2.1): required on a new offer; a legacy row is NULL at the DB, not here.
  incoterm: z.enum(INCOTERMS),
  originCountry: z.string().regex(ORIGIN_COUNTRY_PATTERN, "ISO 3166-1 alpha-2, upper case"),
}).strict()
  .refine((o) => o.stockQty == null || o.stockAsOf != null, { message: "stockQty requires stockAsOf", path: ["stockAsOf"] })
  .refine((o) => !o.validFrom || !o.validUntil || Date.parse(o.validFrom) < Date.parse(o.validUntil), {
    message: "validFrom must be before validUntil", path: ["validUntil"],
  });
export type OfferInput = z.infer<typeof offerInputSchema>;
