/**
 * EBATT-236 Sprint 3 — unit tests for the Atlas KB-ingest Zod schema.
 * Pure in-memory safeParse assertions — no D1, no mocks (§8.1, 8 cases).
 */
import { describe, it, expect } from "vitest";
import {
  kbIngestDumpSchema,
  confidenceScoreSchema,
  certificateSchema,
  productSchema,
} from "@/lib/atlas/kb-ingest-schema";

const HEX64 = "a".repeat(64);

const validComponents = [
  { component_name: "reference_projects", weight: 0.3, contribution: 21, evidence_count: 2 },
  { component_name: "compliance_certificates", weight: 0.2, contribution: 14, evidence_count: 1 },
  { component_name: "manufacturer_tier", weight: 0.15, contribution: 9, evidence_count: 1 },
  { component_name: "field_failure_record", weight: 0.15, contribution: 12, evidence_count: 0 },
  { component_name: "data_freshness", weight: 0.1, contribution: 8, evidence_count: 1 },
  { component_name: "verified_user_evidence", weight: 0.1, contribution: 8, evidence_count: 1 },
];

const validCitation = {
  citation_id: HEX64,
  source_url: "https://example.com/cert.pdf",
  source_class: "certifier",
  content_type: "certificate",
  retrieved_at: "2026-05-30T00:00:00Z",
  issuer_verified: true,
};

const validCertNoIssuedDate = {
  certificate_id: "cert-1",
  manufacturer_id: "mfr-1",
  cert_type: "iec_62619",
  issuer: "TUV Rheinland",
  created_at: "2026-05-30T00:00:00Z",
};

const validScore = {
  score_id: "score-1",
  manufacturer_id: "mfr-1",
  score_value: 72.5,
  chemistry: "lifepo4",
  computed_at: "2026-05-30T00:00:00Z",
  next_decay_check: "2026-08-30T00:00:00Z",
  components: validComponents,
};

describe("kbIngestDumpSchema", () => {
  it("1. accepts a minimal valid dump (1 citation + 1 confidence_score with 6 components)", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      citations: [validCitation],
      confidence_scores: [validScore],
    });
    expect(result.success).toBe(true);
  });

  it("2. rejects a confidence_score whose component weights sum to 0.95", () => {
    const badComponents = validComponents.map((c, i) =>
      i === 0 ? { ...c, weight: 0.25 } : c,
    );
    const result = confidenceScoreSchema.safeParse({
      ...validScore,
      components: badComponents,
    });
    expect(result.success).toBe(false);
  });

  it("3. rejects a confidence_score with both manufacturer_id and product_id set", () => {
    const result = confidenceScoreSchema.safeParse({
      ...validScore,
      manufacturer_id: "mfr-1",
      product_id: "prod-1",
    });
    expect(result.success).toBe(false);
  });

  it("4. rejects a confidence_score with neither id set", () => {
    const { manufacturer_id: _omit, ...noIds } = validScore;
    const result = confidenceScoreSchema.safeParse(noIds);
    expect(result.success).toBe(false);
  });

  it("5. rejects a component_name outside the canonical 6 (field_reports)", () => {
    const badComponents = validComponents.map((c, i) =>
      i === 0 ? { ...c, component_name: "field_reports" } : c,
    );
    const result = confidenceScoreSchema.safeParse({
      ...validScore,
      components: badComponents,
    });
    expect(result.success).toBe(false);
  });

  it("6. rejects a citation_id that is not 64 lowercase hex", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      citations: [{ ...validCitation, citation_id: "A".repeat(64) }],
    });
    expect(result.success).toBe(false);
  });

  it("7. rejects a source_class / content_type outside the SCHEMA-d1 enum", () => {
    const badClass = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      citations: [{ ...validCitation, source_class: "blog" }],
    });
    expect(badClass.success).toBe(false);

    const badType = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      citations: [{ ...validCitation, content_type: "tweet" }],
    });
    expect(badType.success).toBe(false);
  });

  it("8. defaults missing arrays to [] (a dump with only confidence_scores is valid)", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      confidence_scores: [validScore],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.citations).toEqual([]);
      expect(result.data.evidence_chunks).toEqual([]);
      expect(result.data.manufacturers).toEqual([]);
      expect(result.data.audit_log).toEqual([]);
    }
  });

  it("9. accepts a certificate with issued_date omitted (EBATT-243 — unknown cert date)", () => {
    const result = certificateSchema.safeParse(validCertNoIssuedDate);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.issued_date).toBeUndefined();
    }
  });

  it("10. still accepts a certificate with a valid issued_date string, including the legacy epoch sentinel", () => {
    const real = certificateSchema.safeParse({
      ...validCertNoIssuedDate,
      issued_date: "2023-04-01",
    });
    expect(real.success).toBe(true);

    // backward compat: the not-yet-fixed atlas emitter still sends 1970-01-01
    const epoch = certificateSchema.safeParse({
      ...validCertNoIssuedDate,
      issued_date: "1970-01-01",
    });
    expect(epoch.success).toBe(true);
  });
});

// EBATT-315 Sprint 2 — cert_type widening (11 -> 17) + product provenance.

const validProduct = {
  product_id: "prod-1",
  manufacturer_id: "mfr-1",
  chemistry: "lifepo4",
  application_type: "telecom_dc",
  model_number: "SBS-190F",
  created_at: "2026-07-16T00:00:00Z",
  updated_at: "2026-07-16T00:00:00Z",
};

// The 6 NEW document types added over 0053's 11-value compliance taxonomy.
const NEW_CERT_TYPES = [
  "type_test_report", "installation_manual", "om_manual", "msds", "warranty", "brochure",
] as const;

// The 11 PRE-EXISTING values (migration 0053 CHECK) that MUST keep parsing (R9).
const LEGACY_CERT_TYPES = [
  "ul_9540", "ul_9540a", "ul_1973", "iec_62619", "iec_62620", "iec_62133",
  "un_38_3", "nfpa_855_compliance", "ce", "rcm", "other",
] as const;

describe("EBATT-315 Sprint 2 — cert_type widening + product provenance", () => {
  it("1. parses a certificate with each of the 6 new cert_type values", () => {
    // Named check for the headline value...
    const tt = certificateSchema.safeParse({
      ...validCertNoIssuedDate,
      cert_type: "type_test_report",
    });
    expect(tt.success).toBe(true);
    // ...and every new value in the widened enum.
    for (const cert_type of NEW_CERT_TYPES) {
      const result = certificateSchema.safeParse({
        ...validCertNoIssuedDate,
        cert_type,
      });
      expect(result.success, `new cert_type ${cert_type} should parse`).toBe(true);
    }
  });

  it("2. still parses every pre-existing cert_type value (R9 backward compat)", () => {
    for (const cert_type of LEGACY_CERT_TYPES) {
      const result = certificateSchema.safeParse({
        ...validCertNoIssuedDate,
        cert_type,
      });
      expect(result.success, `legacy cert_type ${cert_type} must still parse`).toBe(true);
    }
  });

  it("2b. still rejects a cert_type outside the widened 17-value taxonomy", () => {
    const result = certificateSchema.safeParse({
      ...validCertNoIssuedDate,
      cert_type: "not_a_real_type",
    });
    expect(result.success).toBe(false);
  });

  it("3. parses a product WITH source_url + source_pdf_sha256 and exposes both after parse", () => {
    const result = productSchema.safeParse({
      ...validProduct,
      source_url: "https://example.com/datasheet.pdf",
      source_pdf_sha256: "a".repeat(64),
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.source_url).toBe("https://example.com/datasheet.pdf");
      expect(result.data.source_pdf_sha256).toBe("a".repeat(64));
    }
  });

  it("4. parses a legacy product WITHOUT provenance (both absent -> undefined, not error)", () => {
    const result = productSchema.safeParse(validProduct);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.source_url).toBeUndefined();
      expect(result.data.source_pdf_sha256).toBeUndefined();
    }
  });

  it("5. rejects a malformed source_pdf_sha256 (not 64 lowercase hex)", () => {
    // 63 chars — too short
    const tooShort = productSchema.safeParse({
      ...validProduct,
      source_pdf_sha256: "a".repeat(63),
    });
    expect(tooShort.success).toBe(false);

    // uppercase — sha256Hex requires [a-f0-9]
    const uppercase = productSchema.safeParse({
      ...validProduct,
      source_pdf_sha256: "A".repeat(64),
    });
    expect(uppercase.success).toBe(false);
  });

  it("5b. rejects a non-URL source_url", () => {
    const result = productSchema.safeParse({
      ...validProduct,
      source_url: "not-a-url",
    });
    expect(result.success).toBe(false);
  });
});
