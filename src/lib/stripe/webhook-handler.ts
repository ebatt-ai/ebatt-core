/**
 * Stripe Webhook Handler
 *
 * Processes Stripe webhook events for eBatt.ai payment completion.
 * checkout.session.completed fulfils credit-pack purchases only; any other
 * checkout session is acknowledged and nothing is fulfilled (EBATT-581).
 *
 * Following graceful degradation patterns from ERPNext integration.
 */

import Stripe from "stripe";
import { type WebhookProcessingResult, StripeErrorCode } from "./types";
import { StripeClient, StripeError } from "./client";
import { sendCreditPurchaseReceipt } from "@/lib/delivery/email-receipt";
import { addPurchasedCredits, getCreditBalance } from "@/lib/credits/manager";
import { CREDIT_PACKS } from "@/lib/credits/types";
import { D1Database } from "@/lib/cloudflare-types";

// ============================================================================
// Webhook Event Processing
// ============================================================================

/**
 * Process a credit pack purchase webhook.
 * Grants credits to the user's account and sends receipt email.
 */
async function processCreditPackPurchase(
  session: Stripe.Checkout.Session,
  actions: string[],
): Promise<WebhookProcessingResult> {
  // Extract fields explicitly from raw metadata (no unsafe type assertion)
  const rawMeta = session.metadata || {};
  let userId = rawMeta.customer_user_id;
  const email = rawMeta.customer_email || session.customer_email || "";
  const creditsToGrant = parseInt(rawMeta.credits_to_grant || "", 10);
  const packId = rawMeta.pack_id;

  actions.push(
    `Credit pack purchase: ${packId}, ${creditsToGrant} credits for user ${userId}`,
  );

  if (!userId || !packId || !creditsToGrant || isNaN(creditsToGrant)) {
    actions.push("Missing required metadata: customer_user_id, pack_id, or credits_to_grant");
    return {
      success: false,
      actions,
      error: "Invalid credit pack metadata",
      processedAt: Date.now(),
    };
  }

  // Access D1 via globalThis pattern (same as other API routes)
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | { DB: D1Database }
    | undefined;

  if (!env?.DB) {
    actions.push("D1 database not available via globalThis — cannot grant credits");
    return {
      success: false,
      actions,
      error: "Database unavailable in webhook context",
      processedAt: Date.now(),
    };
  }

  // Validate user exists in D1 (plan step 1C.c)
  const userById = await env.DB.prepare(
    `SELECT id FROM users WHERE id = ?`,
  ).bind(userId).first<{ id: string }>();

  if (!userById) {
    // Fallback: look up by email
    const userByEmail = await env.DB.prepare(
      `SELECT id FROM users WHERE email = ?`,
    ).bind(email).first<{ id: string }>();

    if (!userByEmail) {
      actions.push(`User not found by ID (${userId}) or email (${email})`);
      return {
        success: false,
        actions,
        error: "User not found — cannot grant credits",
        processedAt: Date.now(),
      };
    }

    actions.push(`User ID ${userId} not found, resolved via email to ${userByEmail.id}`);
    userId = userByEmail.id;
  }

  // Look up pack config for price info
  const pack = CREDIT_PACKS[packId as keyof typeof CREDIT_PACKS];
  const priceId = pack?.stripe_price_id || packId;
  const amountPaid = session.amount_total || pack?.price_cents || 0;

  // Grant credits with idempotency guard
  const granted = await addPurchasedCredits(
    userId,
    creditsToGrant,
    session.id,
    priceId,
    amountPaid,
    env,
  );

  if (!granted) {
    actions.push("Failed to grant credits — addPurchasedCredits returned false");
    return {
      success: false,
      actions,
      error: "Failed to grant credits",
      processedAt: Date.now(),
    };
  }

  actions.push(`Granted ${creditsToGrant} credits to user ${userId}`);

  // Send credit purchase receipt email
  let emailSent = false;
  if (email) {
    const balance = await getCreditBalance(userId, env);
    const packName = pack?.description || `${creditsToGrant} Credits`;
    emailSent = await sendCreditPurchaseReceipt({
      email,
      packName,
      creditsAdded: creditsToGrant,
      amountPaid,
      newBalance: balance?.total_credits ?? creditsToGrant,
      paymentId: (session.payment_intent as string) || session.id,
    });
    actions.push(
      emailSent
        ? "Credit purchase receipt email sent"
        : "Credit purchase receipt email failed (non-blocking)",
    );
  }

  return {
    success: true,
    actions,
    creditsPurchased: true,
    emailSent,
    processedAt: Date.now(),
  };
}

/**
 * Handle webhook event routing
 * Routes different event types to appropriate handlers
 */
export async function handleWebhookEvent(
  event: Stripe.Event,
  _stripeClient: StripeClient,
): Promise<WebhookProcessingResult> {
  const actions: string[] = [];

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        actions.push(
          `Processing checkout completion for session ${session.id}`,
        );

        // Credit packs are the only checkout this site sells (EBATT-581
        // removed the per-report checkout).
        if (session.metadata?.purchase_type === "credit_pack") {
          return processCreditPackPurchase(session, actions);
        }

        // Any other session: acknowledge with 2xx so Stripe stops retrying,
        // and fulfil nothing.
        actions.push(
          `Not a credit pack checkout (purchase_type=${session.metadata?.purchase_type ?? "none"}): acknowledged, nothing fulfilled`,
        );
        return {
          success: true,
          actions,
          processedAt: Date.now(),
        };
      }

      case "payment_intent.succeeded": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        actions.push(`Payment intent ${paymentIntent.id} succeeded`);

        // This event is handled primarily by checkout.session.completed
        // We log it for monitoring but don't need separate processing
        return {
          success: true,
          actions,
          processedAt: Date.now(),
        };
      }

      default:
        // Unhandled event type - log but don't error
        actions.push(`Unhandled event type: ${event.type}`);
        return {
          success: true,
          actions,
          processedAt: Date.now(),
        };
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    actions.push(`Error during processing: ${errorMessage}`);

    return {
      success: false,
      actions,
      error: errorMessage,
      processedAt: Date.now(),
    };
  }
}

// ============================================================================
// Webhook Validation
// ============================================================================

/**
 * Validate webhook payload structure
 * Performs basic validation before processing
 */
export function validateWebhookPayload(payload: any): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!payload) {
    errors.push("Webhook payload is required");
    return { valid: false, errors };
  }

  if (!payload.id) {
    errors.push("Event ID is required");
  }

  if (!payload.type) {
    errors.push("Event type is required");
  }

  if (!payload.data?.object) {
    errors.push("Event data object is required");
  }

  if (!payload.created || typeof payload.created !== "number") {
    errors.push("Event creation timestamp is required");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Check if webhook event is too old to process
 * Prevents replay attacks with stale webhooks
 */
export function isEventStale(
  event: Stripe.Event,
  maxAgeMinutes: number = 30,
): boolean {
  const eventAgeMs = Date.now() - event.created * 1000;
  const maxAgeMs = maxAgeMinutes * 60 * 1000;
  return eventAgeMs > maxAgeMs;
}

/**
 * Check if we should process this event
 * Combines validation and staleness checks
 */
export function shouldProcessEvent(event: Stripe.Event): {
  shouldProcess: boolean;
  reason?: string;
} {
  // Validate basic structure
  const validation = validateWebhookPayload(event);
  if (!validation.valid) {
    return {
      shouldProcess: false,
      reason: `Invalid payload: ${validation.errors.join(", ")}`,
    };
  }

  // Check for staleness
  if (isEventStale(event, 30)) {
    return {
      shouldProcess: false,
      reason: "Event is too old (>30 minutes)",
    };
  }

  // Check if we handle this event type
  const handledTypes = [
    "checkout.session.completed",
    "payment_intent.succeeded",
  ];
  if (!handledTypes.includes(event.type)) {
    return {
      shouldProcess: false,
      reason: `Event type ${event.type} is not handled`,
    };
  }

  return { shouldProcess: true };
}

// ============================================================================
// Idempotency and Retry Logic
// ============================================================================

/**
 * Generate idempotency key for webhook processing
 * Prevents duplicate processing of the same event
 */
export function generateIdempotencyKey(event: Stripe.Event): string {
  return `webhook_${event.id}_${event.created}`;
}

/**
 * Check if event has already been processed
 * TODO: Phase 4 - Implement with D1 database storage
 */
export async function isEventProcessed(
  _idempotencyKey: string,
): Promise<boolean> {
  // TODO: Phase 4 - Check D1 database for processed events
  // For now, return false (never processed)
  return false;
}

/**
 * Mark event as processed
 * TODO: Phase 4 - Implement with D1 database storage
 */
export async function markEventProcessed(
  _idempotencyKey: string,
  _result: WebhookProcessingResult,
): Promise<void> {
  // TODO: Phase 4 - Store processing result in D1 database
  // For now, this is a no-op
  // Event processed successfully - stored in Phase 4
}

/**
 * Main webhook processing function with idempotency
 * Combines all validation, processing, and tracking
 */
export async function processWebhookWithIdempotency(
  event: Stripe.Event,
  stripeClient: StripeClient,
): Promise<WebhookProcessingResult> {
  // Check if we should process this event
  const shouldProcess = shouldProcessEvent(event);
  if (!shouldProcess.shouldProcess) {
    return {
      success: true,
      actions: [`Skipped: ${shouldProcess.reason}`],
      processedAt: Date.now(),
    };
  }

  // Generate idempotency key
  const idempotencyKey = generateIdempotencyKey(event);

  // Check if already processed (Phase 4)
  const alreadyProcessed = await isEventProcessed(idempotencyKey);
  if (alreadyProcessed) {
    return {
      success: true,
      actions: ["Event already processed (idempotency check)"],
      processedAt: Date.now(),
    };
  }

  // Process the event
  const result = await handleWebhookEvent(event, stripeClient);

  // Mark as processed (Phase 4)
  await markEventProcessed(idempotencyKey, result);

  return result;
}

// ============================================================================
// Error Recovery and Retry
// ============================================================================

/**
 * Determine if webhook processing should be retried
 * Based on error type and attempt count
 */
export function shouldRetryWebhook(
  error: Error,
  attemptCount: number,
  maxRetries: number = 3,
): boolean {
  if (attemptCount >= maxRetries) {
    return false;
  }

  if (error instanceof StripeError) {
    // Don't retry validation or configuration errors
    if (
      error.code === StripeErrorCode.VALIDATION_ERROR ||
      error.code === StripeErrorCode.CONFIG_ERROR ||
      error.code === StripeErrorCode.AUTHENTICATION_ERROR
    ) {
      return false;
    }

    // Retry service errors and rate limits
    if (
      error.code === StripeErrorCode.SERVICE_ERROR ||
      error.code === StripeErrorCode.RATE_LIMITED
    ) {
      return true;
    }
  }

  // Default: retry unknown errors
  return true;
}

/**
 * Calculate retry delay with exponential backoff
 */
export function getRetryDelay(attemptCount: number): number {
  const baseDelay = 1000; // 1 second
  const maxDelay = 30000; // 30 seconds
  const delay = baseDelay * Math.pow(2, attemptCount - 1);
  return Math.min(delay, maxDelay);
}
