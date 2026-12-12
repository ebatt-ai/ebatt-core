/**
 * Stripe API Client
 *
 * HTTP client for Stripe payment processing for credit-pack checkout, session
 * retrieval and webhook verification.
 * Used for eBatt.ai Monetization MVP payment integration.
 *
 * @see https://stripe.com/docs/api
 */

import Stripe from "stripe";
import {
  type StripeClientConfig,
  type CreateCheckoutResponse,
  type CreditPackCheckoutRequest,
  type CreditPackSessionMetadata,
  StripeErrorCode,
} from "./types";
import { CREDIT_PACKS } from "@/lib/credits/types";

const DEFAULT_TIMEOUT = 30000;
const DEFAULT_API_VERSION = "2024-12-18.acacia" as const;

export class StripeError extends Error {
  constructor(
    public code: StripeErrorCode,
    message: string,
    public statusCode?: number,
    public stripeError?: any,
  ) {
    super(message);
    this.name = "StripeError";
  }
}

export class StripeClient {
  private stripe: Stripe;
  private webhookSecret: string;
  private timeout: number;

  constructor(config: StripeClientConfig) {
    this.webhookSecret = config.webhookSecret;
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT;

    this.stripe = new Stripe(config.secretKey, {
      apiVersion:
        (config.apiVersion as Stripe.LatestApiVersion) ?? DEFAULT_API_VERSION,
      timeout: this.timeout,
      telemetry: false, // Disable telemetry for CloudFlare Workers
      httpClient: Stripe.createFetchHttpClient(), // Use fetch() instead of Node http module for CF Workers
    });
  }

  // ==========================================================================
  // Private Methods
  // ==========================================================================

  private parseStripeError(error: any): StripeError {
    if (error.type) {
      switch (error.type) {
        case "StripeCardError":
          return new StripeError(
            StripeErrorCode.PAYMENT_ERROR,
            error.message || "Card payment failed",
            402,
            error,
          );
        case "StripeInvalidRequestError":
          return new StripeError(
            StripeErrorCode.VALIDATION_ERROR,
            error.message || "Invalid request parameters",
            400,
            error,
          );
        case "StripeAPIError":
          return new StripeError(
            StripeErrorCode.SERVICE_ERROR,
            error.message || "Stripe API error",
            502,
            error,
          );
        case "StripeConnectionError":
          return new StripeError(
            StripeErrorCode.SERVICE_ERROR,
            "Failed to connect to Stripe",
            503,
            error,
          );
        case "StripeAuthenticationError":
          return new StripeError(
            StripeErrorCode.AUTHENTICATION_ERROR,
            "Invalid Stripe API credentials",
            401,
            error,
          );
        case "StripeRateLimitError":
          return new StripeError(
            StripeErrorCode.RATE_LIMITED,
            "Stripe API rate limit exceeded",
            429,
            error,
          );
        default:
          return new StripeError(
            StripeErrorCode.UNKNOWN_ERROR,
            error.message || "Unknown Stripe error",
            500,
            error,
          );
      }
    }

    // Non-Stripe errors
    if (error instanceof Error) {
      return new StripeError(
        StripeErrorCode.UNKNOWN_ERROR,
        `Unexpected error: ${error.message}`,
        500,
        error,
      );
    }

    return new StripeError(
      StripeErrorCode.UNKNOWN_ERROR,
      "Unknown error occurred",
      500,
      error,
    );
  }

  // ==========================================================================
  // Checkout Session Methods
  // ==========================================================================

  /**
   * Create a Stripe checkout session for credit pack purchase.
   * Uses inline price_data.
   */
  async createCreditPackCheckout(
    request: CreditPackCheckoutRequest,
  ): Promise<CreateCheckoutResponse> {
    try {
      const pack = CREDIT_PACKS[request.packId];
      if (!pack) {
        return {
          success: false,
          error: `Invalid pack ID: ${request.packId}`,
        };
      }

      const metadata: CreditPackSessionMetadata = {
        purchase_type: "credit_pack",
        pack_id: request.packId,
        credits_to_grant: String(pack.credits),
        customer_email: request.email,
        customer_user_id: request.userId,
        created_at: new Date().toISOString(),
        tenant_id: request.tenantId,
      };

      const stripeMetadata: Record<string, string> = {};
      for (const [key, value] of Object.entries(metadata)) {
        stripeMetadata[key] = String(value);
      }

      // Use tenant prefix from metadata if provided, fallback to eBatt.ai
      const productPrefix = request.tenantProductPrefix || "eBatt.ai";

      const session = await this.stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        customer_email: request.email,
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: {
                name: pack.credits === 1
                  ? `${productPrefix} — ${pack.description}`
                  : `${productPrefix} Credit Pack — ${pack.description}`,
                description: pack.credits === 1
                  ? "One professional PDF report — no watermark"
                  : `${pack.credits} professional PDF report credits`,
              },
              unit_amount: pack.price_cents,
            },
            quantity: 1,
          },
        ],
        mode: "payment",
        success_url: request.successUrl,
        cancel_url: request.cancelUrl,
        metadata: stripeMetadata,
        payment_intent_data: {
          metadata: stripeMetadata,
        },
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // 30 minutes
      });

      return {
        success: true,
        sessionId: session.id,
        checkoutUrl: session.url || undefined,
      };
    } catch (error) {
      const stripeError = this.parseStripeError(error);
      return {
        success: false,
        error: stripeError.message,
      };
    }
  }

  /**
   * Retrieve a checkout session by ID
   * Used for verifying payment completion
   */
  async getCheckoutSession(
    sessionId: string,
  ): Promise<Stripe.Checkout.Session> {
    try {
      return await this.stripe.checkout.sessions.retrieve(sessionId, {
        expand: ["payment_intent"],
      });
    } catch (error) {
      throw this.parseStripeError(error);
    }
  }

  // ==========================================================================
  // Webhook Methods
  // ==========================================================================

  /**
   * Verify and parse a Stripe webhook event
   * Validates the webhook signature and returns the parsed event
   */
  async verifyWebhook(
    payload: string | Buffer,
    signature: string,
  ): Promise<Stripe.Event> {
    try {
      return this.stripe.webhooks.constructEvent(
        payload,
        signature,
        this.webhookSecret,
      );
    } catch (error) {
      throw new StripeError(
        StripeErrorCode.WEBHOOK_ERROR,
        `Webhook signature verification failed: ${error instanceof Error ? error.message : "Unknown error"}`,
        400,
        error,
      );
    }
  }

  // ==========================================================================
  // Health Check
  // ==========================================================================

  /**
   * Check if Stripe is accessible and credentials are valid
   */
  async healthCheck(): Promise<{
    ok: boolean;
    account?: string;
    error?: string;
  }> {
    try {
      const account = await this.stripe.accounts.retrieve();
      return {
        ok: true,
        account: (account as any).display_name || account.id,
      };
    } catch (error) {
      const stripeError = this.parseStripeError(error);
      return {
        ok: false,
        error: `${stripeError.code}: ${stripeError.message}`,
      };
    }
  }
}

/**
 * Create Stripe client from environment variables
 * Throws if required env vars are missing
 */
export function createStripeClient(env?: {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}): StripeClient {
  const secretKey = env?.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY;
  const webhookSecret =
    env?.STRIPE_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET;

  if (!secretKey) {
    throw new StripeError(
      StripeErrorCode.CONFIG_ERROR,
      "STRIPE_SECRET_KEY environment variable is required",
    );
  }
  if (!webhookSecret) {
    throw new StripeError(
      StripeErrorCode.CONFIG_ERROR,
      "STRIPE_WEBHOOK_SECRET environment variable is required",
    );
  }

  return new StripeClient({ secretKey, webhookSecret });
}
