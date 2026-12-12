/**
 * EBATT-714 Sprint 1 (spec §4.1): the catalogue evidence vocabulary and request shapes. An evidence
 * document is a product_documents row owned by the operator (spec §2.3). DV-4: a price list is
 * evidence for a model or a rating, never a price load. Client-safe: zod only.
 */
import { z } from "zod";

export const EVIDENCE_DOCUMENT_TYPES = ["datasheet", "test_report", "vendor_statement", "price_list", "other"] as const;
export type EvidenceDocumentType = (typeof EVIDENCE_DOCUMENT_TYPES)[number];

/** product_documents.source_table of an evidence row; source_id repeats the row id. */
export const EVIDENCE_SOURCE_TABLE = "catalogue_evidence";
export const EVIDENCE_ID_PREFIX = "pdoc_ev_";
/** The newest evidence rows the list returns. */
export const EVIDENCE_LIST_MAX = 50;

const TITLE_MAX = 300;
const ISSUER_MAX = 200;
const URL_MAX = 2048;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The operator-only route that streams an evidence file; an upload's source_url holds this path. */
export function evidenceFilePath(id: string): string {
  return `/api/v1/admin/catalogue/evidence/${encodeURIComponent(id)}`;
}

/** A `YYYY-MM-DD` that names a real day (the catalogue-review schemas.ts rule). */
function isCalendarDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export const evidenceMetadataSchema = z
  .object({
    documentType: z.enum(EVIDENCE_DOCUMENT_TYPES),
    title: z.string().trim().min(1).max(TITLE_MAX),
    issuer: z.string().trim().min(1).max(ISSUER_MAX).optional(),
    issuedDate: z.string().regex(ISO_DATE).refine(isCalendarDate, "issuedDate is not a calendar date"),
  })
  .strict();
export type EvidenceMetadata = z.infer<typeof evidenceMetadataSchema>;

export const evidenceUrlRequestSchema = evidenceMetadataSchema
  .extend({ url: z.string().url().max(URL_MAX).refine((url) => url.startsWith("https://"), "url must be https") })
  .strict();
export type EvidenceUrlRequest = z.infer<typeof evidenceUrlRequestSchema>;

/** One stored evidence document as every route returns it. */
export interface EvidenceDocument {
  id: string;
  documentType: string;
  title: string;
  issuer: string | null;
  issuedDate: string;
  sourceUrl: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
}
