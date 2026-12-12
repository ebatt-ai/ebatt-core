/**
 * EBATT-714 Sprint 1 (spec §5 cases 1–2): the catalogue evidence vocabulary and request shapes.
 * The schemas are what the Sprint 2 routes and the Sprint 5 upload form both parse, so a loosened
 * field or a reordered vocabulary has to fail here first.
 */
import { describe, expect, it } from "vitest";
import {
  EVIDENCE_DOCUMENT_TYPES,
  EVIDENCE_LIST_MAX,
  evidenceFilePath,
  evidenceMetadataSchema,
  evidenceUrlRequestSchema,
} from "@/lib/products/evidence-types";

const valid = {
  documentType: "datasheet",
  title: "Cell datasheet",
  issuer: "Example Cells",
  issuedDate: "2026-10-01",
};

function paths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }): string[] {
  return result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("evidenceMetadataSchema", () => {
  it("parses a complete metadata object", () => {
    const parsed = evidenceMetadataSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(valid);
  });

  it("accepts metadata without the optional issuer", () => {
    const { issuer: _issuer, ...rest } = valid;
    expect(evidenceMetadataSchema.safeParse(rest).success).toBe(true);
  });

  it("fails on a missing title and names the field", () => {
    const result = evidenceMetadataSchema.safeParse({ ...valid, title: undefined });
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("title");
  });

  it("fails on an unknown document type and names the field", () => {
    const result = evidenceMetadataSchema.safeParse({ ...valid, documentType: "whitepaper" });
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("documentType");
  });

  it("fails on a date that is not a calendar day and names the field", () => {
    const result = evidenceMetadataSchema.safeParse({ ...valid, issuedDate: "2026-02-30" });
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("issuedDate");
    expect(result.success ? [] : result.error.issues.map((issue) => issue.message)).toContain(
      "issuedDate is not a calendar date",
    );
  });

  it("fails on an unknown key (strict) and reports it", () => {
    const result = evidenceMetadataSchema.safeParse({ ...valid, priceLoad: 12 });
    expect(result.success).toBe(false);
    expect(result.success ? [] : result.error.issues.map((issue) => issue.code)).toContain("unrecognized_keys");
  });

  it("keeps the five document types in the spec's order and the list cap at 50", () => {
    expect(EVIDENCE_DOCUMENT_TYPES).toEqual(["datasheet", "test_report", "vendor_statement", "price_list", "other"]);
    expect(EVIDENCE_LIST_MAX).toBe(50);
  });
});

describe("evidenceUrlRequestSchema", () => {
  it("accepts an https URL", () => {
    expect(evidenceUrlRequestSchema.safeParse({ ...valid, url: "https://example.com/a.pdf" }).success).toBe(true);
  });

  it("refuses an http URL and names the field", () => {
    const result = evidenceUrlRequestSchema.safeParse({ ...valid, url: "http://example.com/a.pdf" });
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("url");
  });

  it("refuses a URL over 2048 characters", () => {
    const url = `https://example.com/${"a".repeat(2049 - "https://example.com/".length)}`;
    expect(url).toHaveLength(2049);
    const result = evidenceUrlRequestSchema.safeParse({ ...valid, url });
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("url");
  });

  it("fails on a missing url", () => {
    const result = evidenceUrlRequestSchema.safeParse(valid);
    expect(result.success).toBe(false);
    expect(paths(result)).toContain("url");
  });
});

describe("evidenceFilePath", () => {
  it("encodes the id into the operator-only file route", () => {
    expect(evidenceFilePath("pdoc ev/1")).toBe("/api/v1/admin/catalogue/evidence/pdoc%20ev%2F1");
  });
});
