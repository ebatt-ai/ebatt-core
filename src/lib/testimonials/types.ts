/**
 * EBATT-961 (testimonials-2026-12, TM_S1) — the testimonial row and its vocabularies.
 * The stored shape is `testimonials` (0131); under the #646 owner-module pattern,
 * generated/types.ts re-exports these names and declares none of them.
 */
import type { UsageEventKind } from "@/lib/usage/types";

export const TESTIMONIAL_STATUSES = ["submitted", "approved", "declined", "withdrawn"] as const;
export type TestimonialStatus = (typeof TESTIMONIAL_STATUSES)[number];

/** The three byline choices (OD-58.5); the rendered text is the panel's, not a stored column. */
export const TESTIMONIAL_NAME_STYLES = ["initial", "role_country", "company"] as const;
export type TestimonialNameStyle = (typeof TESTIMONIAL_NAME_STYLES)[number];

/** The consent text version the author ticked (PRD "Source texts"): not user-facing. */
export const TESTIMONIAL_CONSENT_VERSION = "testimonial-consent@1";

/** The nine feature ids, in the PRD table order. */
export const TESTIMONIAL_FEATURE_IDS = [
  "ieee485", "h2venting", "ups", "raps", "spatial",
  "equipmentrack", "pdf", "assistant", "search",
] as const;
export type TestimonialFeatureId = (typeof TESTIMONIAL_FEATURE_IDS)[number];

/** One entry of the feature list; features.ts owns the labels and proof kinds. */
export interface TestimonialFeature {
  id: TestimonialFeatureId;
  label: string;
  kinds: readonly UsageEventKind[];
}

/** One `testimonials` row exactly as 0131 stores it; JSON columns are text, parsed by callers. */
export interface TestimonialRow {
  id: string;
  tenant_id: string;
  user_id: string;
  body: string | null;
  byline: string | null;
  name_style: TestimonialNameStyle;
  company_permission: number;
  features_ticked: string | null;
  features_proven: string | null;
  content_sha256: string | null;
  consent_version: string;
  status: TestimonialStatus;
  submitted_at: string;
  decided_at: string | null;
  decided_by: string | null;
  withdrawn_at: string | null;
  github_issue_number: number | null;
}

/** The exact bytes hashed into content_sha256 (PRD T1): fixed key order, no whitespace. */
export function canonicalContent(
  body: string,
  byline: string,
  featuresProven: readonly TestimonialFeatureId[],
): string {
  return JSON.stringify({ body, byline, features_proven: featuresProven });
}
