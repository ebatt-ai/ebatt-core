// Credit system types for eBatt.ai freemium model

export interface CreditBalance {
  user_id: string;
  total_credits: number;
  free_credits: number; // From signup bonus
  purchased_credits: number; // From credit pack purchases
  used_credits: number;
  expired_credits: number;
  next_expiry_date?: string; // When next batch of credits expire
}

export interface CreditTransaction {
  id: number;
  user_id: string;
  credit_type: "signup_bonus" | "purchased" | "promotional";
  credits_granted: number;
  credits_used: number;
  credits_remaining: number;
  granted_date: string;
  expiry_date?: string;
  expires: boolean;
  stripe_session_id?: string;
  stripe_price_id?: string;
  purchase_amount?: number;
}

export interface PDFDownload {
  id: number;
  user_id?: string; // null for anonymous Draft downloads
  calculator_type: "ieee485" | "hydrogen-venting";
  pdf_tier: "draft" | "submission";
  calculation_hash: string;
  download_timestamp: string;
  credits_deducted: number;
  credit_transaction_id?: number;
  file_size_bytes?: number;
  generation_time_ms?: number;
}

export interface CreditUsageResult {
  success: boolean;
  credits_deducted: number;
  remaining_balance: number;
  error?: string;
  transaction_id?: number;
}

export interface CreditCheckResult {
  can_download: boolean;
  credits_available: number;
  credits_needed: number;
  tier_available: "draft" | "submission" | "none";
  message: string;
}

// Credit costs for different operations
export const CREDIT_COSTS = {
  draft_pdf: 0, // Draft PDFs are free (unlimited)
  submission_pdf: 1, // Submission PDFs cost 1 credit
  design_package: 3, // Package upgrade: flat 3 credits for N drafts → Pro (EBATT-215 FR-price-3)
  document_set: 3, // Full document-set collation download (EBATT-338). Independent of `design_package` so pricing can be tuned separately.
  project_package: 3, // Assembled project package (EBATT-547, D6). Independent of `document_set` so pricing can be tuned separately.
  expert_request: 5, // Expert review request: 5 credits, refundable while pending (EBATT-225)
  vendor_lead_unlock: 1, // Vendor unlocks a lead's contact details (EBATT-229a §2.6)
  vendor_lead_starter_grant: 3, // ADR-011, EBATT-232: 3 promotional credits on manufacturer approval
} as const;

// Credit pack configurations
export const CREDIT_PACKS = {
  single: {
    credits: 1,
    price_cents: 4900, // $49
    stripe_price_id: "price_single_1_credit",
    description: "1 Professional Report",
    per_report_cost: 4900, // $49.00 per report
  },
  starter: {
    credits: 5,
    price_cents: 14900, // $149
    stripe_price_id: "price_starter_5_credits",
    description: "5 Professional Reports",
    per_report_cost: 2980, // $29.80 per report
  },
  professional: {
    credits: 10,
    price_cents: 24900, // $249
    stripe_price_id: "price_professional_10_credits",
    description: "10 Professional Reports",
    per_report_cost: 2490, // $24.90 per report
  },
  enterprise: {
    credits: 25,
    price_cents: 49900, // $499
    stripe_price_id: "price_enterprise_25_credits",
    description: "25 Professional Reports",
    per_report_cost: 1996, // $19.96 per report
  },
} as const;
