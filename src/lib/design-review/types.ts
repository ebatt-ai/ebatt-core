/** The order's lifecycle. No transition is enforced beyond the operator's enum choice. */
export const DESIGN_REVIEW_STATUSES = [
  "requested",
  "accepted",
  "in_review",
  "delivered",
  "cancelled",
] as const;
export type DesignReviewStatus = (typeof DESIGN_REVIEW_STATUSES)[number];

/** What the order is for. The enum is stored verbatim. */
export const DESIGN_REVIEW_SCOPES = ["single_system", "by_quote"] as const;
export type DesignReviewScope = (typeof DESIGN_REVIEW_SCOPES)[number];

/** The D1 row, snake_case exactly as migration 0119 stores it. */
export interface DesignReviewOrderRow {
  id: string;
  user_id: string;
  org_id: string | null;
  project_context_id: string | null;
  scope: DesignReviewScope;
  price_minor: number | null;
  currency: string;
  status: DesignReviewStatus;
  terms_version: string;
  terms_accepted_at: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** What the API returns for one order; no email address and no user id. */
export interface DesignReviewOrderView {
  id: string;
  scope: DesignReviewScope;
  priceMinor: number | null;
  currency: string;
  status: DesignReviewStatus;
  termsVersion: string;
  termsAcceptedAt: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
