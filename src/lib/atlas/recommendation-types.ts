// src/lib/atlas/recommendation-types.ts
// EBATT-238 — types for the Atlas-backed assistant recommendation card.
// Field names mirror the EBATT-236 migrations (0045/0047) exactly.

/** The only atlas_stage value that may be surfaced (PRD §7 #1). */
export const APPROVED_STAGE = "approved" as const;

/** Default minimum confidence (0-100) a recommendation must clear. */
export const DEFAULT_MIN_CONFIDENCE = 40;

/** Maximum recommendations a single tool call returns. */
export const MAX_RECOMMENDATIONS = 5;

/** The 6 canonical confidence components (PRD §6.3 / migration 0047 CHECK). */
export type AtlasComponentName =
  | "reference_projects"
  | "compliance_certificates"
  | "manufacturer_tier"
  | "field_failure_record"
  | "data_freshness"
  | "verified_user_evidence";

/** One row of atlas_confidence_components (0047). */
export interface AtlasConfidenceComponent {
  componentName: AtlasComponentName;
  weight: number; // 0-1
  contribution: number; // points contributed to the 0-100 total
  evidenceCount: number;
}

/** A single approved, confidence-scored recommendation. */
export interface AtlasRecommendation {
  scoreId: string;
  manufacturerId: string;
  manufacturerName: string;
  /** atlas_stage — always "approved" by construction (asserted pre-return). */
  atlasStage: string;
  /** Present only for product-level scores. */
  productId: string | null;
  productModel: string | null;
  chemistry: string;
  scoreValue: number; // 0-100
  computedAt: string; // ISO
  components: AtlasConfidenceComponent[];
  evidence: {
    certificateCount: number;
    referenceProjectCount: number;
  };
}

export type AtlasRecommendationReason = "ok" | "no_approved_match" | "empty_kb";

/** Tool/card payload. */
export interface AtlasRecommendationOutput {
  recommendations: AtlasRecommendation[];
  reason: AtlasRecommendationReason;
  query: {
    application: string | null;
    chemistry: string | null;
    minConfidence: number;
  };
  message: string;
}
