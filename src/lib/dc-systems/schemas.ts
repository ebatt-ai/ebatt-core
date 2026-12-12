/**
 * Zod schemas for POST /api/v1/dc-systems/recommend (EBATT-304 Sprint 1).
 * Mirrors src/lib/cabinets/schemas.ts. Client-safe: currency NAMES and the
 * vintage format only — no proprietary factors (spec §2.5).
 */
import { z } from "zod";
import { dcSystemCalculateInputSchema } from "@/lib/calculations/shared/dc-system-schemas";

/** Keys of INDICATIVE_USD_PER_UNIT (tables.ts L54). Extending currencies means
 *  extending BOTH together — the DB invariant that keeps unsupported_currency
 *  unreachable from stored rows (§2.4). Values (names) are client-safe. */
export const DC_SUPPORTED_CURRENCIES = ["USD", "AUD"] as const;

/** e.g. "2019-2020" or "2024". */
export const dataVintageSchema = z.string().regex(/^\d{4}(-\d{4})?$/);

/** ISO 3166-1 alpha-2, upper case — the form publisher rows store (EBATT-678 §4.3). */
export const deliveryCountrySchema = z.string().regex(/^[A-Z]{2}$/);

/** Body of POST /api/v1/dc-systems/recommend. The calculation object is
 *  NESTED (not flattened) because dcSystemCalculateInputSchema is a ZodEffects
 *  (.refine at L43–46) and cannot be .extend()ed — nesting reuses it verbatim. */
export const dcSystemRecommendInputSchema = z.object({
  calculation: dcSystemCalculateInputSchema,
  landedCostCurrency: z.enum(DC_SUPPORTED_CURRENCIES).default("USD"),
  delivery: z
    .object({
      latitudeDeg: z.number().min(-90).max(90),
      longitudeDeg: z.number().min(-180).max(180),
    })
    .optional(),
  /** Absent → no market filter and no price-age rule (EBATT-678 §2). */
  deliveryCountry: deliveryCountrySchema.optional(),
});

export type DcSystemRecommendInput = z.infer<typeof dcSystemRecommendInputSchema>;
