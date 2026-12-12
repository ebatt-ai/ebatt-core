/**
 * EBATT-315 Sprint 3 — Zod contract for the `battery_documents` row.
 * DOCUMENT_TYPES mirrors migration 0066 `battery_documents.document_type` CHECK
 * member-for-member (9 values, same order). Shapes are SPEC.md §4 verbatim.
 * Pure leaf contract — imports only zod.
 */
import { z } from "zod";

export const DOCUMENT_TYPES = [
  "datasheet", "type_test_report", "installation_manual", "om_manual",
  "msds", "compliance_cert", "warranty", "brochure", "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const batteryDocumentRowSchema = z.object({
  id: z.string().min(1),
  manufacturer_id: z.number().int(),          // FK -> manufacturers.id (INTEGER, 0003:9)
  battery_id: z.number().int().nullable(),    // FK -> batteries.id, ON DELETE SET NULL
  document_type: z.enum(DOCUMENT_TYPES),
  cert_standard: z.string().nullable(),       // preserves atlas cert_type value verbatim
  title: z.string().nullable(),
  issuer: z.string().nullable(),
  issued_date: z.string().nullable(),         // TEXT ISO (mirrors atlas_certificates, 0053)
  expires_date: z.string().nullable(),
  source_url: z.string().url(),               // ALWAYS kept (provenance), even when mirrored
  atlas_certificate_id: z.string().nullable(),// plain TEXT — NO FK (D-11)
  atlas_citation_id: z.string().nullable(),   // plain TEXT — NO FK (D-11)
  r2_key: z.string().nullable(),              // objects/{sha256} in DATASHEET_STORAGE; NULL = link-only
  sha256: z.string().length(64).nullable(),
  size_bytes: z.number().int().nullable(),
  mime_type: z.string().nullable(),
  tenant_id: z.string(),
  created_at: z.number().int(),               // INTEGER epoch (battery-family convention)
});
export type BatteryDocumentRow = z.infer<typeof batteryDocumentRowSchema>;
