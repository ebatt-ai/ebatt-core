/**
 * Zod schemas for Document Register API validation (EBATT-029A).
 */
import { z } from 'zod';
import { DOC_TYPES_V2, type DocType } from './types';

// EBATT-539 (D-12): every DOC_TYPES_V2 value — the list UploadDocumentModal
// offers, and it POSTs here — plus the 12 remaining legacy values, so dormant
// legacy callers keep parsing. The hand-kept list this replaces stopped at the
// original 15 V2 values and rejected 12 values the modal offered.
const LEGACY_DOC_TYPES = [
  'CALCULATION', 'RFQ', 'QUOTATION', 'EVALUATION', 'TEST_CERTIFICATE', 'COMPLIANCE',
  'DRAWING', 'DATASHEET', 'INSTALLATION', 'MAINTENANCE', 'SHIPPING', 'OTHER',
] as const;
const docTypeEnum = z.enum(
  [...DOC_TYPES_V2, ...LEGACY_DOC_TYPES] as unknown as [DocType, ...DocType[]],
);

const originatorEnum = z.enum(['USER', 'SUPPLIER', 'STAFF', 'SYSTEM']);

const docStatusEnum = z.enum(['S0', 'S1', 'S2', 'S3', 'S4', 'S5']);

const changeReasonCategoryEnum = z.enum([
  'DESIGN_CHANGE', 'REVIEWER_COMMENT', 'SUPPLIER_CLARIFICATION',
  'ERROR_CORRECTION', 'SCOPE_CHANGE', 'REGULATORY_UPDATE',
]);

/** Schema for creating a new document in the register. */
export const createDocSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(500),
  docType: docTypeEnum,
  originator: originatorEnum.optional().default('USER'),
});

export type CreateDocInput = z.infer<typeof createDocSchema>;

/** Schema for transitioning document status. */
export const transitionStatusSchema = z.object({
  targetStatus: docStatusEnum,
});

export type TransitionStatusInput = z.infer<typeof transitionStatusSchema>;

/** Schema for creating a new document version/revision. */
export const createVersionSchema = z
  .object({
    sha256: z.string().length(64).regex(/^[a-f0-9]+$/),
    r2Key: z.string().min(1),
    fileSizeBytes: z.number().int().min(1),
    filename: z.string().min(1).max(255),
    fileType: z.string().min(1).max(50),
    changeReason: z.string().max(1000).optional(),
    changeCategory: changeReasonCategoryEnum.optional(),
    uploadId: z.string().optional(),
  })
  // EBATT-BUGFIX-2965: the download route serves `r2_key` verbatim and the only
  // in-repo writers produce `objects/${sha256}` (src/lib/doc-register/storage.ts),
  // so a version may only name the content-addressed key of the bytes it describes.
  // The message is fixed and never echoes the submitted key.
  .superRefine((value, ctx) => {
    if (value.r2Key !== `objects/${value.sha256}`) {
      ctx.addIssue({
        code: 'custom',
        path: ['r2Key'],
        message: 'r2Key must be objects/<sha256> matching the sha256 field',
      });
    }
  });

export type CreateVersionInput = z.infer<typeof createVersionSchema>;

/** Schema for listing register entries (query params). */
export const listRegisterQuerySchema = z.object({
  projectId: z.string().min(1),
});

export type ListRegisterQuery = z.infer<typeof listRegisterQuerySchema>;
