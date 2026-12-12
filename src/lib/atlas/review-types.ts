/**
 * EBATT-242 Sprint 1 — types for the Atlas manufacturer review/approval surface.
 *
 * Module-local types (the codebase uses per-module Atlas types, not
 * generated/types). Shapes are the spec §4 interfaces verbatim; the
 * atlas_review_decisions audit row is mirrored by AtlasReviewDecision.
 */
import type { ProductReadiness } from "./promotion-readiness"; // EBATT-316 Sprint 1

export interface AtlasReviewListItem {
  manufacturer_id: string;
  name: string;
  country: string | null;
  region: string | null;
  atlas_stage: string;
  source_balance_satisfied: number; // 0 | 1
  product_count: number;
  certificate_count: number;
  // EBATT-316 Sprint 4: distinct atlas products ever promoted to the core catalog.
  promoted_product_count: number;
  created_at: string;
}

export interface AtlasReviewCertificate {
  certificate_id: string;
  product_id: string | null;
  cert_type: string;
  issuer: string;
  issued_date: string | null;
  expires_date: string | null;
  third_party_witnessed: number;
  document_url: string | null;
}

export interface AtlasDataQualityFlag {
  code:
    | "placeholder_issuer"
    | "missing_issued_date"
    | "null_expires_date"
    | "duplicate_model"
    | "source_balance_unsatisfied";
  severity: "warn" | "info";
  message: string;
  ref?: string; // certificate_id or product_id
}

export interface AtlasReviewDetail {
  manufacturer_id: string;
  name: string;
  country: string | null;
  region: string | null;
  atlas_stage: string;
  source_balance_satisfied: number;
  manufacturer_tier: number | null; // from atlas_manufacturer_curation (EBATT-241)
  products: Array<{
    product_id: string;
    model_number: string;
    chemistry: string;
    application_type: string | null;
    voltage_nominal: number | null;
    capacity_ah: number | null;
    form_factor: string | null;
    // EBATT-318 Sprint 3: atlas product provenance URL (hasProductDatasheet).
    source_url: string | null;
    // EBATT-316 Sprint 4: promotion-readiness overlay (derived, not stored columns).
    readiness: ProductReadiness;
    promoted: boolean;
    last_promoted_at: string | null;
  }>;
  certificates: AtlasReviewCertificate[];
  flags: AtlasDataQualityFlag[];
  latest_decision: AtlasReviewDecision | null;
  created_at: string;
}

export interface AtlasReviewDecision {
  decision_id: string;
  manufacturer_id: string;
  reviewer_user_id: string;
  reviewer_email: string;
  decision: "approve" | "reject";
  reason: string | null;
  source_balance_at_decision: number;
  composite_at_decision: number | null;
  decided_at: string;
}
