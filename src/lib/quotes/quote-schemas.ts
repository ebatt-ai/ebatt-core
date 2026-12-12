/**
 * Zod input schemas for creating a quote from an RFQ (EBATT-664 Sprint 4; ADR-048, ADR-052).
 *
 * Split out of `quote-create.ts` per plan §18.5: the schemas are the route's input contract, while
 * `quote-create.ts` owns the authorisation read and the batched write. Everything here is
 * re-exported from `quote-create.ts`, so the import surface is unchanged.
 */
import { z } from "zod";
import { QUOTE_LINE_KINDS } from "./quote-types";

export const quoteLineInputSchema = z
  .object({
    kind: z.enum(QUOTE_LINE_KINDS),
    description: z.string().min(1).max(300),
    brand: z.string().max(120).nullable().optional(),
    model: z.string().max(120).nullable().optional(),
    quantity: z.number().int().min(1).max(1_000_000),
    unitPriceMinor: z.number().int().min(-100_000_000).max(100_000_000),
    costMinor: z.number().int().min(0).max(100_000_000).nullable().optional(),
    taxable: z.boolean().optional(),
    leadTimeDays: z.number().int().min(0).max(3650).nullable().optional(),
  })
  .superRefine((line, ctx) => {
    if (line.kind === "rebate" && line.unitPriceMinor > 0) {
      ctx.addIssue({
        code: "custom",
        message: "A rebate line's unitPriceMinor must be zero or negative.",
      });
    }
    if (line.kind !== "rebate" && line.unitPriceMinor < 0) {
      ctx.addIssue({
        code: "custom",
        message: "Only a rebate line may carry a negative unitPriceMinor.",
      });
    }
  });

export const createQuoteFromRfqSchema = z
  .object({
    rfqId: z.string().min(1).max(100),
    marketId: z.string().regex(/^[A-Z]{2}$/),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    importerOfRecord: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
    discloseSupplier: z.boolean().optional(),
    lines: z.array(quoteLineInputSchema).min(1).max(50),
  })
  // A6: a seller may only zero the GST of the market it is quoting, never another market's.
  .superRefine((input, ctx) => {
    if (input.importerOfRecord != null && input.importerOfRecord !== input.marketId) {
      ctx.addIssue({
        code: "custom",
        path: ["importerOfRecord"],
        message: "importerOfRecord must equal marketId.",
      });
    }
  });
export type CreateQuoteFromRfqInput = z.infer<typeof createQuoteFromRfqSchema>;
