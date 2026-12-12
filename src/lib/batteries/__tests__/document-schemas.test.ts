/**
 * EBATT-315 Sprint 3 — parse/reject tests for the battery_documents Zod contract.
 * Shared valid-row fixture overridden one field per case (§5 Sprint-3 cases).
 */
import { describe, it, expect } from "vitest";
import { DOCUMENT_TYPES, batteryDocumentRowSchema } from "../document-schemas";

const validRow = {
  id: "doc_1",
  manufacturer_id: 7,
  battery_id: 42,
  document_type: "datasheet" as const,
  cert_standard: null,
  title: "PowerSafe SBS datasheet",
  issuer: null,
  issued_date: "2026-01-01",
  expires_date: null,
  source_url: "https://example.com/datasheet.pdf",
  atlas_certificate_id: null,
  atlas_citation_id: null,
  r2_key: null,
  sha256: null,
  size_bytes: null,
  mime_type: "application/pdf",
  tenant_id: "ebatt",
  created_at: 1_760_000_000,
};

describe("batteryDocumentRowSchema", () => {
  it("should accept every DOCUMENT_TYPES member and reject an unknown type", () => {
    for (const t of DOCUMENT_TYPES) {
      expect(batteryDocumentRowSchema.safeParse({ ...validRow, document_type: t }).success).toBe(true);
    }
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, document_type: "invoice" }).success).toBe(false);
  });

  it("should accept a valid source_url and reject a non-URL", () => {
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, source_url: "not-a-url" }).success).toBe(false);
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, source_url: "https://cdn.example.com/x.pdf" }).success).toBe(true);
  });

  it("should accept a manufacturer-level document (battery_id null, nullable text fields null)", () => {
    const mfrDoc = {
      ...validRow,
      battery_id: null,
      cert_standard: null,
      title: null,
      issuer: null,
      issued_date: null,
      mime_type: null,
    };
    expect(batteryDocumentRowSchema.safeParse(mfrDoc).success).toBe(true);
  });

  it("should reject an sha256 that is not 64 chars but accept null and a 64-char value", () => {
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, sha256: "abc123" }).success).toBe(false);
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, sha256: null }).success).toBe(true);
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, sha256: "a".repeat(64) }).success).toBe(true);
  });

  it("should reject a non-integer manufacturer_id", () => {
    expect(batteryDocumentRowSchema.safeParse({ ...validRow, manufacturer_id: 7.5 }).success).toBe(false);
  });
});
