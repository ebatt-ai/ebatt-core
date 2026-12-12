/**
 * Tests for the Atlas HTTP client (EBATT-ATLAS-001, realigned EBATT-240).
 * Covers: env-guarded constructor throw, the live Atlas /query wire shapes
 * (Citation provenance + MIME contentType, ConfidenceScore with 6 components),
 * and the Answer citation invariant. Does NOT exercise fetch — there is no
 * production caller of query() yet, so this is contract-only.
 *
 * Spec §5 cases are marked with [SPEC].
 */
import { describe, it, expect } from "vitest";
import {
  AtlasClient,
  AtlasUnavailableError,
  Citation,
  ConfidenceScore,
  Answer,
} from "@/lib/atlas/client";

// A live-wire citation: Atlas provenance class + MIME contentType.
const citation = {
  citationId: "a".repeat(64),
  sourceUrl: "https://example.com/cert.pdf",
  sourceClass: "manufacturer-direct" as const,
  contentType: "application/pdf" as const,
  retrievedAt: "2026-05-20T00:00:00Z",
  issuerVerified: true,
};

// The 6 canonical confidence components (engine emits exactly 6).
const COMPONENT_NAMES = [
  "reference_projects",
  "compliance_certificates",
  "manufacturer_tier",
  "field_failure_record",
  "data_freshness",
  "verified_user_evidence",
] as const;

const confidenceScore = {
  composite: 82.5,
  decayAppliedDays: 3,
  components: COMPONENT_NAMES.map((name, i) => ({
    name,
    weight: 0.1 + i * 0.05,
    value: 70 + i,
    rationale: `rationale for ${name}`,
    contributingCitations: [citation],
  })),
};

describe("AtlasClient — env-unset behaviour", () => {
  it("[SPEC] throws AtlasUnavailableError on query() when ATLAS_API_BASE_URL is unset", async () => {
    const client = new AtlasClient(undefined);
    await expect(client.query("anything")).rejects.toBeInstanceOf(
      AtlasUnavailableError,
    );
  });

  it("throws AtlasUnavailableError on health() when ATLAS_API_BASE_URL is unset", async () => {
    const client = new AtlasClient(undefined);
    await expect(client.health()).rejects.toBeInstanceOf(AtlasUnavailableError);
  });
});

describe("Answer — live /query wire", () => {
  it("[SPEC] parses a non-refused Answer and exposes confidenceScore.composite + all 6 components", () => {
    const result = Answer.safeParse({
      refused: false,
      text: "Verified answer with grounding.",
      citations: [citation],
      applicationContextAcknowledged: true,
      confidenceScore,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.confidenceScore?.composite).toBe(82.5);
    expect(result.data.confidenceScore?.components).toHaveLength(6);
    for (const c of result.data.confidenceScore!.components) {
      expect(typeof c.value).toBe("number");
      expect(typeof c.rationale).toBe("string");
    }
  });

  it("[SPEC] parses a refused Answer (confidenceScore: null, refusal.code: out-of-domain)", () => {
    const result = Answer.safeParse({
      refused: true,
      text: null,
      citations: [],
      confidenceScore: null,
      refusal: {
        code: "out-of-domain",
        missing: ["independent_source"],
        suggestion: "Ask a battery-domain question.",
      },
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.refusal?.code).toBe("out-of-domain");
    expect(result.data.confidenceScore).toBeNull();
  });

  it("[SPEC] rejects refused=false with empty citations[] (refine invariant)", () => {
    const result = Answer.safeParse({
      refused: false,
      text: "This would be a hallucination — no grounding",
      citations: [],
    });
    expect(result.success).toBe(false);
  });
});

describe("Citation schema — live wire vs old eBatt-D1 enums", () => {
  it("[SPEC] accepts manufacturer-direct / application/pdf (real wire)", () => {
    const result = Citation.safeParse(citation);
    expect(result.success).toBe(true);
  });

  it("[SPEC] rejects the old eBatt-D1 enums (sourceClass: manufacturer_self / contentType: datasheet)", () => {
    const result = Citation.safeParse({
      ...citation,
      sourceClass: "manufacturer_self",
      contentType: "datasheet",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a citation missing sourceUrl", () => {
    const { sourceUrl: _omitted, ...withoutUrl } = citation;
    const result = Citation.safeParse(withoutUrl);
    expect(result.success).toBe(false);
  });
});

describe("ConfidenceScore — exactly 6 components", () => {
  it("[SPEC] rejects a ConfidenceScore with fewer than 6 components", () => {
    const result = ConfidenceScore.safeParse({
      ...confidenceScore,
      components: confidenceScore.components.slice(0, 5),
    });
    expect(result.success).toBe(false);
  });
});
