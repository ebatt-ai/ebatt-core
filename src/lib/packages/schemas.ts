/**
 * Zod validation schemas for package download requests (EBATT-029C Sprint 1).
 */
import { z } from 'zod';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';

/** Schema for single document download. */
export const singleDocSchema = z.object({
  docId: z.string().uuid(),
  projectId: z.string().uuid(),
});

/** Schema for category bundle download. */
export const categoryBundleSchema = z.object({
  // EBATT-332 Sprint 2 — converged on the single authoritative DOC_TYPES_V2
  // vocabulary (28 values). The legacy 13-item enum (CALCULATION/DRAWING/…) is
  // retired; no doc_register row uses it. Proven z.enum-over-const-tuple cast:
  // save-deliverable-tool.ts:17.
  category: z.enum(DOC_TYPES_V2 as unknown as [string, ...string[]]),
  projectId: z.string().uuid(),
});

/** Schema for custom selection download. */
export const customSelectionSchema = z.object({
  docIds: z.string().transform((val) => val.split(',')).pipe(
    z.array(z.string().uuid()).min(1).max(100),
  ),
  projectId: z.string().uuid(),
});

export type SingleDocInput = z.infer<typeof singleDocSchema>;
export type CategoryBundleInput = z.infer<typeof categoryBundleSchema>;
export type CustomSelectionInput = z.infer<typeof customSelectionSchema>;

// ---------------------------------------------------------------------------
// EBATT-215 — Package upgrade + regeneration schemas (Spec §4.4)
// ---------------------------------------------------------------------------

/** 20 MB decoded PDF cap per item. Max base64 string length = ceil(bytes * 4/3). */
export const PDF_BASE64_MAX_BYTES = 20 * 1024 * 1024;
export const PDF_BASE64_MAX_STRING = Math.ceil((PDF_BASE64_MAX_BYTES * 4) / 3);

/** Defensive upper bound on batch upgrade size. */
export const MAX_ITEMS_PER_PACKAGE = 20;

export const packageUpgradeItemSchema = z.object({
  docRegisterId: z.string().uuid(),
  pdfBase64: z.string().max(PDF_BASE64_MAX_STRING),
});

export const packageUpgradeRequestSchema = z.object({
  projectId: z.string().uuid(),
  items: z.array(packageUpgradeItemSchema).min(1).max(MAX_ITEMS_PER_PACKAGE),
});

export const regenerationRequestSchema = z.object({
  docRegisterId: z.string().uuid(),
  pdfBase64: z.string().max(PDF_BASE64_MAX_STRING),
});

export type PackageUpgradeRequestParsed = z.infer<typeof packageUpgradeRequestSchema>;
export type PackageUpgradeItemParsed = z.infer<typeof packageUpgradeItemSchema>;
export type RegenerationRequestParsed = z.infer<typeof regenerationRequestSchema>;

// ---------------------------------------------------------------------------
// EBATT-266 Sprint 2 — cover-attach request (POST /packages/upgrade/cover)
// ---------------------------------------------------------------------------

/**
 * Body for the cover-attach endpoint. `purchaseId` accepts a number or a numeric
 * string (JSON callers may send either); the route coerces it with `Number()`
 * for the SQL `package_purchases.id` (INTEGER) lookup and to rebuild the R2 key.
 * `coverBase64` is the client-rendered 00-Transmittal.pdf, bounded by the same
 * 20 MB PDF cap as the upgrade items.
 */
export const coverAttachRequestSchema = z.object({
  purchaseId: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
  coverBase64: z.string().min(1).max(PDF_BASE64_MAX_STRING),
});

export type CoverAttachRequestParsed = z.infer<typeof coverAttachRequestSchema>;

// ---------------------------------------------------------------------------
// EBATT-338 — Document-set checkout (credits-only) request schema (Spec §4.4)
// ---------------------------------------------------------------------------

/** POST /api/v1/packages/document-set request body (EBATT-338). */
export const documentSetCheckoutSchema = z.object({ projectId: z.string().uuid() });
export type DocumentSetCheckoutInput = z.infer<typeof documentSetCheckoutSchema>;
