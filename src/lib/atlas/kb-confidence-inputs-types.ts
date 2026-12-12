// src/lib/atlas/kb-confidence-inputs-types.ts (EBATT-239, Sprint 1)
// DTOs for the Atlas KB confidence-inputs read endpoint.
// snake_case keys mirror the atlas consumer (ATLAS-013 S1) + ATLAS-013 SPEC §9.
// These keys are the load-bearing wire contract — do NOT rename to camelCase.

export interface KbCitationDto {
  citation_id: string;
  source_url: string;
  source_class: string; // D1-native enum (atlas maps to its Literal)
  content_type: string; // D1-native enum (atlas maps to its Literal)
  retrieved_at: string;
  issuer_verified: boolean; // from INTEGER 0|1
}

export interface KbReferenceProjectDto {
  ref_project_id: string;
  project_name: string;
  deployment_year: number;
  application_type: string;
  country: string | null;
  chemistry_at_deployment: string;
  citation: KbCitationDto | null;
}

export interface KbCertificateDto {
  certificate_id: string;
  cert_type: string;
  issuer: string;
  issued_date: string | null;
  expires_date: string | null;
  third_party_witnessed: boolean; // from INTEGER 0|1
  document_url: string | null;
  citation: KbCitationDto | null;
}

export interface KbFieldFailureDto {
  incident_id: string;
  severity: "catastrophic" | "major" | "minor";
  incident_date: string;
  country: string | null;
  description: string | null;
  citation: KbCitationDto | null;
}

export interface KbConfidenceInputsResult {
  manufacturer_id: string;
  name: string;
  atlas_stage: string; // always "approved" (hard block)
  chemistry: string | null; // modal across atlas_products; null if no products
  manufacturer_tier: number | null; // null — no ebatt source (documented gap)
  manufacturer_years_operating: number | null; // null — no ebatt source (documented gap)
  reference_projects: KbReferenceProjectDto[];
  certificates: KbCertificateDto[];
  field_failures: KbFieldFailureDto[];
  verified_user_evidence: { count: number; rating: number | null }; // {0, null} — no ebatt source
}
