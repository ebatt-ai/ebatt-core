/**
 * Stripe Integration Types
 *
 * TypeScript definitions for Stripe payment processing integration
 * used in the eBatt.ai Monetization MVP.
 *
 * Following schema-first architecture with domain-specific types
 * that map to Stripe API objects at service boundaries.
 */

// ============================================================================
// Checkout Session Types
// ============================================================================

/** Response from checkout session creation */
export interface CreateCheckoutResponse {
  /** Success status */
  success: boolean;
  /** Stripe checkout session ID */
  sessionId?: string;
  /** Stripe checkout URL for redirect */
  checkoutUrl?: string;
  /** Error message if failed */
  error?: string;
}

// ============================================================================
// Webhook Types
// ============================================================================

/** Webhook event types we handle */
export type WebhookEventType =
  | "checkout.session.completed"
  | "payment_intent.succeeded";

/** Webhook processing result */
export interface WebhookProcessingResult {
  /** Processing success */
  success: boolean;
  /** Actions taken */
  actions: string[];
  /** Email sent */
  emailSent?: boolean;
  /** Credits purchased (credit pack webhook) */
  creditsPurchased?: boolean;
  /** Error message if failed */
  error?: string;
  /** Processing timestamp */
  processedAt: number;
}

// ============================================================================
// Credit Pack Checkout Types
// ============================================================================

/** Valid credit pack IDs */
export type CreditPackId = "single" | "starter" | "professional" | "enterprise";

/** Request to create a credit pack checkout session */
export interface CreditPackCheckoutRequest {
  /** Credit pack to purchase */
  packId: CreditPackId;
  /** Customer email */
  email: string;
  /** Authenticated user ID */
  userId: string;
  /** Success URL after payment */
  successUrl: string;
  /** Cancel URL if payment cancelled */
  cancelUrl: string;
  /** Tenant product name prefix (e.g. "eBatt.ai", "ethosPower.ai") */
  tenantProductPrefix?: string;
  /** Tenant ID for checkout metadata */
  tenantId?: string;
}

/** Metadata stored in Stripe session for credit pack purchases */
export interface CreditPackSessionMetadata {
  /** Discriminator: always "credit_pack" for credit purchases */
  purchase_type: "credit_pack";
  /** Pack ID from CREDIT_PACKS */
  pack_id: CreditPackId;
  /** Number of credits to grant on fulfillment */
  credits_to_grant: string;
  /** Customer email for receipt */
  customer_email: string;
  /** Authenticated user ID for D1 lookup */
  customer_user_id: string;
  /** Timestamp when checkout was created */
  created_at: string;
  /** Tenant ID for multi-tenancy */
  tenant_id?: string;
}

// ============================================================================
// Client Configuration
// ============================================================================

/** Stripe client configuration */
export interface StripeClientConfig {
  /** Stripe secret key */
  secretKey: string;
  /** Webhook signing secret */
  webhookSecret: string;
  /** Stripe API version */
  apiVersion?: string;
  /** Request timeout in milliseconds */
  timeout?: number;
}

// ============================================================================
// Error Handling
// ============================================================================

/** Stripe error categories */
export enum StripeErrorCode {
  /** Configuration missing or invalid */
  CONFIG_ERROR = "STRIPE_CONFIG_ERROR",
  /** API authentication failed */
  AUTHENTICATION_ERROR = "STRIPE_AUTH_ERROR",
  /** Card declined or payment failed */
  PAYMENT_ERROR = "STRIPE_PAYMENT_ERROR",
  /** Invalid request parameters */
  VALIDATION_ERROR = "STRIPE_VALIDATION_ERROR",
  /** Rate limit exceeded */
  RATE_LIMITED = "STRIPE_RATE_LIMITED",
  /** Stripe service unavailable */
  SERVICE_ERROR = "STRIPE_SERVICE_ERROR",
  /** Webhook signature validation failed */
  WEBHOOK_ERROR = "STRIPE_WEBHOOK_ERROR",
  /** Unknown error */
  UNKNOWN_ERROR = "STRIPE_UNKNOWN_ERROR",
}

/** Stripe operation error */
export interface StripeError {
  /** Error code */
  code: StripeErrorCode;
  /** Human-readable error message */
  message: string;
  /** Original Stripe error details */
  stripeError?: any;
  /** Additional context */
  context?: Record<string, any>;
}
