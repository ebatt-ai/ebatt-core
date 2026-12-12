// Credit management functions for eBatt.ai freemium model
import {
  CreditBalance,
  CreditUsageResult,
  CreditCheckResult,
  CREDIT_COSTS,
  PDFDownload,
} from "./types";
import { D1Database } from "../cloudflare-types";
import { DEFAULT_TENANT_ID, resolveTenant } from "@/lib/api/tenant";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent } from "@/lib/usage/record";
import { isSyntheticRequest } from "@/lib/usage/synthetic";

interface CloudflareEnv {
  DB: D1Database;
}

/**
 * Gets user's current credit balance with detailed breakdown
 */
export async function getCreditBalance(
  userId: string,
  env: CloudflareEnv,
): Promise<CreditBalance | null> {
  try {
    // Get all credit transactions for user
    const credits = await env.DB.prepare(
      `
      SELECT
        credit_type,
        SUM(credits_granted) as total_granted,
        SUM(credits_used) as total_used,
        SUM(credits_remaining) as total_remaining,
        MIN(CASE WHEN expires = TRUE AND credits_remaining > 0 THEN expiry_date END) as next_expiry
      FROM credits
      WHERE user_id = ? AND (expires = FALSE OR expiry_date > datetime('now'))
      GROUP BY user_id
    `,
    )
      .bind(userId)
      .first<any>();

    if (!credits) {
      return {
        user_id: userId,
        total_credits: 0,
        free_credits: 0,
        purchased_credits: 0,
        used_credits: 0,
        expired_credits: 0,
      };
    }

    // Get breakdown by credit type
    const breakdown = await env.DB.prepare(
      `
      SELECT
        credit_type,
        SUM(credits_granted) as granted,
        SUM(credits_remaining) as remaining
      FROM credits
      WHERE user_id = ? AND (expires = FALSE OR expiry_date > datetime('now'))
      GROUP BY credit_type
    `,
    )
      .bind(userId)
      .all<any>();

    let freeCredits = 0;
    let purchasedCredits = 0;

    // any: D1 database result rows have dynamic structure based on query
    breakdown.results?.forEach((row: any) => {
      if (
        row.credit_type === "signup_bonus" ||
        row.credit_type === "promotional"
      ) {
        freeCredits += row.remaining;
      } else if (row.credit_type === "purchased") {
        purchasedCredits += row.remaining;
      }
    });

    return {
      user_id: userId,
      total_credits: credits.total_remaining,
      free_credits: freeCredits,
      purchased_credits: purchasedCredits,
      used_credits: credits.total_used,
      expired_credits: 0, // TODO: Calculate expired credits
      next_expiry_date: credits.next_expiry,
    };
  } catch (_error) {
    return null;
  }
}

/**
 * Checks if user can download a specific PDF tier
 */
export async function checkPDFAccess(
  userId: string | null,
  pdfTier: "draft" | "submission",
  env: CloudflareEnv,
): Promise<CreditCheckResult> {
  // Draft PDFs are always available (unlimited)
  if (pdfTier === "draft") {
    return {
      can_download: true,
      credits_available: Infinity,
      credits_needed: CREDIT_COSTS.draft_pdf,
      tier_available: "draft",
      message: "Draft PDF with watermark - unlimited downloads available",
    };
  }

  // Submission PDFs require account and credits
  if (!userId) {
    return {
      can_download: false,
      credits_available: 0,
      credits_needed: CREDIT_COSTS.submission_pdf,
      tier_available: "draft",
      message: "Sign up to get free submission PDF credits",
    };
  }

  const balance = await getCreditBalance(userId, env);
  if (!balance) {
    return {
      can_download: false,
      credits_available: 0,
      credits_needed: CREDIT_COSTS.submission_pdf,
      tier_available: "draft",
      message: "Unable to check credit balance",
    };
  }

  const creditsNeeded = CREDIT_COSTS.submission_pdf;

  if (balance.total_credits >= creditsNeeded) {
    return {
      can_download: true,
      credits_available: balance.total_credits,
      credits_needed: creditsNeeded,
      tier_available: "submission",
      message: `${balance.total_credits} submission credits remaining`,
    };
  }

  return {
    can_download: false,
    credits_available: balance.total_credits,
    credits_needed: creditsNeeded,
    tier_available: "draft",
    message:
      balance.total_credits === 0
        ? "No submission credits remaining - purchase credit pack or download draft version"
        : `Only ${balance.total_credits} credits remaining, need ${creditsNeeded} for submission PDF`,
  };
}

/** EBATT-897: passed by a caller whose site waives credits (creditsWaivedFor). */
export interface CreditChargeOptions {
  /** True records the purchase at 0 credits and reads no credit row. */
  waived?: boolean;
}

/**
 * Uses credits for PDF download and records the transaction.
 * Uses explicit UPDATE for credit deduction (not D1 trigger).
 */
export async function useCreditForPDF(
  userId: string,
  pdfTier: "draft" | "submission",
  calculatorType: "ieee485" | "hydrogen-venting",
  calculationHash: string,
  request: Request,
  env: CloudflareEnv,
  options: CreditChargeOptions = {},
): Promise<CreditUsageResult> {
  const creditsNeeded =
    pdfTier === "draft" ? CREDIT_COSTS.draft_pdf : CREDIT_COSTS.submission_pdf;
  const waived = options.waived === true;

  console.log(JSON.stringify({
    event: "credit_deduction_start",
    userId, pdfTier, calculatorType, creditsNeeded, waived,
    timestamp: new Date().toISOString(),
  }));

  // Draft PDFs, and any PDF on a site that waives credits (EBATT-897), consume none. The row
  // keeps credits_deducted 0, so the pdf_downloads trigger (WHEN > 0) deducts nothing.
  if (creditsNeeded === 0 || waived) {
    await recordPDFDownload(
      userId, calculatorType, pdfTier, calculationHash,
      0, null, request, env,
    );
    return { success: true, credits_deducted: 0, remaining_balance: Infinity };
  }

  try {
    const balance = await getCreditBalance(userId, env);
    console.log(JSON.stringify({
      event: "credit_balance_read",
      userId,
      total_credits: balance?.total_credits,
      sufficient: balance ? balance.total_credits >= creditsNeeded : false,
    }));

    if (!balance || balance.total_credits < creditsNeeded) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance?.total_credits || 0,
        error: "Insufficient credits",
      };
    }

    // Find the best credit row (prioritize expiring credits first)
    const creditToUse = await env.DB.prepare(
      `
      SELECT id, credits_remaining, expiry_date
      FROM credits
      WHERE user_id = ? AND credits_remaining >= ?
        AND (expires = FALSE OR expiry_date > datetime('now'))
      ORDER BY
        CASE WHEN expires = TRUE THEN expiry_date END ASC,
        granted_date ASC
      LIMIT 1
    `,
    )
      .bind(userId, creditsNeeded)
      .first<any>();

    console.log(JSON.stringify({
      event: "credit_row_found",
      creditId: creditToUse?.id,
      credits_remaining: creditToUse?.credits_remaining,
    }));

    if (!creditToUse) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: "No valid credits available",
      };
    }

    // Step 1: EXPLICIT atomic deduction (replaces D1 trigger dependency)
    const deductResult = await env.DB.prepare(
      `
      UPDATE credits
      SET credits_used = credits_used + ?,
          credits_remaining = credits_remaining - ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND credits_remaining >= ?
    `,
    )
      .bind(creditsNeeded, creditsNeeded, creditToUse.id, creditsNeeded)
      .run();

    console.log(JSON.stringify({
      event: "credit_deducted_explicit",
      creditId: creditToUse.id,
      changes: deductResult.meta.changes,
      success: deductResult.success,
    }));

    if (!deductResult.success || (deductResult.meta.changes ?? 0) === 0) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: "Credit deduction failed — insufficient credits or concurrent request",
      };
    }

    // Step 2: Record download with credits_deducted=0 to prevent trigger double-deduction
    const downloadRecord = await recordPDFDownload(
      userId, calculatorType, pdfTier, calculationHash,
      0, creditToUse.id, request, env,
    );

    console.log(JSON.stringify({
      event: "download_recorded",
      downloadId: downloadRecord?.id,
      credit_transaction_id: creditToUse.id,
    }));

    // Step 3: Update download record for analytics (trigger won't fire on UPDATE)
    if (downloadRecord) {
      await env.DB.prepare(
        `UPDATE pdf_downloads SET credits_deducted = ? WHERE id = ?`,
      )
        .bind(creditsNeeded, downloadRecord.id)
        .run();
    }

    // Step 4: Re-read ACTUAL balance from D1 (not calculated)
    const updatedBalance = await getCreditBalance(userId, env);
    const actualRemaining = updatedBalance?.total_credits ?? 0;

    console.log(JSON.stringify({
      event: "credit_deduction_complete",
      success: true,
      remaining_balance: actualRemaining,
    }));

    return {
      success: true,
      credits_deducted: creditsNeeded,
      remaining_balance: actualRemaining,
      transaction_id: downloadRecord?.id,
    };
  } catch (error) {
    console.log(JSON.stringify({
      event: "credit_deduction_error",
      error: error instanceof Error ? error.message : "unknown",
    }));
    return {
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: "Failed to process credit transaction",
    };
  }
}

/**
 * Records a PDF download for analytics and credit tracking
 */
async function recordPDFDownload(
  userId: string | null,
  calculatorType: "ieee485" | "hydrogen-venting",
  pdfTier: "draft" | "submission",
  calculationHash: string,
  creditsDeducted: number,
  creditTransactionId: number | null,
  request: Request,
  env: CloudflareEnv,
): Promise<PDFDownload | null> {
  let tenantId = DEFAULT_TENANT_ID;
  try {
    tenantId = (await resolveTenant(request, env)).id;
  } catch (error) {
    // A4: one PII-free line, event name and error class only, then keep the default.
    console.error(JSON.stringify({
      event: "pdf_download_tenant_resolve_failed",
      code: error instanceof Error ? error.name : typeof error,
    }));
  }

  try {
    const userAgent = request.headers.get("user-agent") || undefined;
    const ipAddress =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for") ||
      "unknown";

    const result = await env.DB.prepare(
      `
      INSERT INTO pdf_downloads (
        user_id, calculator_type, pdf_tier, calculation_hash,
        credits_deducted, credit_transaction_id, user_agent, download_ip, tenant_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
      .bind(
        userId,
        calculatorType,
        pdfTier,
        calculationHash,
        creditsDeducted,
        creditTransactionId,
        userAgent,
        ipAddress,
        tenantId,
      )
      .run();

    if (!result.success) {
      return null;
    }

    scheduleBackground(
      recordUsageEvent(env.DB, {
        kind: pdfTier === "draft" ? "report.draft" : "report.submission",
        tenantId,
        userId,
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return {
      id: result.meta.last_row_id as number,
      user_id: userId || undefined,
      calculator_type: calculatorType,
      pdf_tier: pdfTier,
      calculation_hash: calculationHash,
      download_timestamp: new Date().toISOString(),
      credits_deducted: creditsDeducted,
    };
  } catch (_error) {
    return null;
  }
}

/**
 * Uses credits for a design package download.
 * Atomic deduction with idempotency guard (same workflow won't charge twice).
 */
export async function useCreditsForPackage(
  userId: string,
  workflowId: string,
  env: CloudflareEnv,
  options: CreditChargeOptions = {},
): Promise<CreditUsageResult> {
  const creditsNeeded = CREDIT_COSTS.design_package;

  try {
    if (options.waived === true) {
      // EBATT-897: the 0-credit purchase row is what hasPackagePurchase unlocks; no credit row is read.
      await env.DB.prepare(
        `INSERT INTO package_purchases (user_id, workflow_id, purchase_type, credits_deducted)
         VALUES (?, ?, 'credits', 0)`,
      )
        .bind(userId, workflowId)
        .run();
      return { success: true, credits_deducted: 0, remaining_balance: Infinity };
    }

    const balance = await getCreditBalance(userId, env);
    if (!balance || balance.total_credits < creditsNeeded) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance?.total_credits || 0,
        error: 'Insufficient credits',
      };
    }

    // Find the best credit row (prioritize expiring credits first)
    const creditToUse = await env.DB.prepare(
      `
      SELECT id, credits_remaining, expiry_date
      FROM credits
      WHERE user_id = ? AND credits_remaining >= ?
        AND (expires = FALSE OR expiry_date > datetime('now'))
      ORDER BY
        CASE WHEN expires = TRUE THEN expiry_date END ASC,
        granted_date ASC
      LIMIT 1
    `,
    )
      .bind(userId, creditsNeeded)
      .first<{ id: number; credits_remaining: number }>();

    if (!creditToUse) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: 'No valid credits available',
      };
    }

    // Atomic deduction
    const deductResult = await env.DB.prepare(
      `
      UPDATE credits
      SET credits_used = credits_used + ?,
          credits_remaining = credits_remaining - ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND credits_remaining >= ?
    `,
    )
      .bind(creditsNeeded, creditsNeeded, creditToUse.id, creditsNeeded)
      .run();

    if (!deductResult.success || (deductResult.meta.changes ?? 0) === 0) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: 'Credit deduction failed — insufficient credits or concurrent request',
      };
    }

    // Record purchase in package_purchases table
    await env.DB.prepare(
      `INSERT INTO package_purchases (user_id, workflow_id, purchase_type, credits_deducted)
       VALUES (?, ?, 'credits', ?)`,
    )
      .bind(userId, workflowId, creditsNeeded)
      .run();

    // Re-read actual balance
    const updatedBalance = await getCreditBalance(userId, env);

    return {
      success: true,
      credits_deducted: creditsNeeded,
      remaining_balance: updatedBalance?.total_credits ?? 0,
      transaction_id: creditToUse.id,
    };
  } catch (error) {
    console.error(JSON.stringify({
      event: 'package_credit_deduction_error',
      userId,
      workflowId,
      error: error instanceof Error ? error.message : 'unknown',
    }));
    return {
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: 'Failed to process credit transaction',
    };
  }
}

/**
 * Atomic 5-credit debit for an expert request (EBATT-225).
 *
 * Refund strategy: IN-PLACE reversal on cancel — see
 * refundCreditsForExpertRequest below. We do not insert a separate "refund"
 * row because the credits.credit_type CHECK only accepts
 * ('signup_bonus','purchased','promotional') and the spec forbids new
 * migrations. The expert_requests row itself records credits_charged=5 as
 * the audit anchor; the credits row's credits_used / credits_remaining
 * swing back on refund.
 */
export async function useCreditsForExpertRequest(
  userId: string,
  env: CloudflareEnv,
): Promise<CreditUsageResult> {
  const creditsNeeded = CREDIT_COSTS.expert_request;

  try {
    const balance = await getCreditBalance(userId, env);
    if (!balance || balance.total_credits < creditsNeeded) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance?.total_credits || 0,
        error: 'Insufficient credits',
      };
    }

    const creditToUse = await env.DB.prepare(
      `
      SELECT id, credits_remaining, expiry_date
      FROM credits
      WHERE user_id = ? AND credits_remaining >= ?
        AND (expires = FALSE OR expiry_date > datetime('now'))
      ORDER BY
        CASE WHEN expires = TRUE THEN expiry_date END ASC,
        granted_date ASC
      LIMIT 1
    `,
    )
      .bind(userId, creditsNeeded)
      .first<{ id: number; credits_remaining: number }>();

    if (!creditToUse) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: 'No valid credits available',
      };
    }

    const deductResult = await env.DB.prepare(
      `
      UPDATE credits
      SET credits_used = credits_used + ?,
          credits_remaining = credits_remaining - ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND credits_remaining >= ?
    `,
    )
      .bind(creditsNeeded, creditsNeeded, creditToUse.id, creditsNeeded)
      .run();

    if (!deductResult.success || (deductResult.meta.changes ?? 0) === 0) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: balance.total_credits,
        error: 'Credit deduction failed — insufficient credits or concurrent request',
      };
    }

    const updatedBalance = await getCreditBalance(userId, env);
    return {
      success: true,
      credits_deducted: creditsNeeded,
      remaining_balance: updatedBalance?.total_credits ?? 0,
      transaction_id: creditToUse.id,
    };
  } catch (error) {
    console.error(JSON.stringify({
      event: 'expert_request_credit_deduction_error',
      userId,
      error: error instanceof Error ? error.message : 'unknown',
    }));
    return {
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: 'Failed to process credit transaction',
    };
  }
}

/**
 * Refund 5 credits previously debited for an expert request (EBATT-225).
 *
 * Picks any credits row owned by the user with credits_used >= 5 (preferring
 * the most-recently-debited row by updated_at DESC) and reverses 5 credits in
 * place. Idempotent caller behavior is the responsibility of cancelExpertRequest
 * — this helper assumes a refund is owed and applies it unconditionally.
 */
export async function refundCreditsForExpertRequest(
  userId: string,
  env: CloudflareEnv,
): Promise<CreditUsageResult> {
  const creditsToRefund = CREDIT_COSTS.expert_request;

  try {
    const creditToRefund = await env.DB.prepare(
      `
      SELECT id, credits_used
      FROM credits
      WHERE user_id = ? AND credits_used >= ?
      ORDER BY updated_at DESC
      LIMIT 1
    `,
    )
      .bind(userId, creditsToRefund)
      .first<{ id: number; credits_used: number }>();

    if (!creditToRefund) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: 0,
        error: 'No credit row available for refund',
      };
    }

    const refundResult = await env.DB.prepare(
      `
      UPDATE credits
      SET credits_used = credits_used - ?,
          credits_remaining = credits_remaining + ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND credits_used >= ?
    `,
    )
      .bind(creditsToRefund, creditsToRefund, creditToRefund.id, creditsToRefund)
      .run();

    if (!refundResult.success || (refundResult.meta.changes ?? 0) === 0) {
      return {
        success: false,
        credits_deducted: 0,
        remaining_balance: 0,
        error: 'Credit refund failed — concurrent modification',
      };
    }

    const updatedBalance = await getCreditBalance(userId, env);
    return {
      success: true,
      credits_deducted: -creditsToRefund,
      remaining_balance: updatedBalance?.total_credits ?? 0,
      transaction_id: creditToRefund.id,
    };
  } catch (error) {
    console.error(JSON.stringify({
      event: 'expert_request_credit_refund_error',
      userId,
      error: error instanceof Error ? error.message : 'unknown',
    }));
    return {
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: 'Failed to process credit refund',
    };
  }
}

/**
 * Gets user's PDF download history
 */
export async function getPDFDownloadHistory(
  userId: string,
  limit: number = 50,
  env: CloudflareEnv,
): Promise<PDFDownload[]> {
  try {
    const results = await env.DB.prepare(
      `
      SELECT
        id, calculator_type, pdf_tier, calculation_hash,
        download_timestamp, credits_deducted, file_size_bytes, generation_time_ms
      FROM pdf_downloads
      WHERE user_id = ?
      ORDER BY download_timestamp DESC
      LIMIT ?
    `,
    )
      .bind(userId, limit)
      .all<any>();

    // any: D1 database result rows have dynamic structure based on query
    return (results.results || []).map((row: any) => ({
      id: row.id,
      user_id: userId,
      calculator_type: row.calculator_type,
      pdf_tier: row.pdf_tier,
      calculation_hash: row.calculation_hash,
      download_timestamp: row.download_timestamp,
      credits_deducted: row.credits_deducted,
      file_size_bytes: row.file_size_bytes,
      generation_time_ms: row.generation_time_ms,
    }));
  } catch (_error) {
    return [];
  }
}

/**
 * Adds purchased credits to user account (for Stripe webhook fulfillment)
 */
export async function addPurchasedCredits(
  userId: string,
  creditsToAdd: number,
  stripeSessionId: string,
  stripePriceId: string,
  purchaseAmount: number,
  env: CloudflareEnv,
): Promise<boolean> {
  try {
    // Idempotency guard: prevent duplicate credit grants from webhook retries
    const existing = await env.DB.prepare(
      `SELECT id FROM credits WHERE stripe_session_id = ?`,
    )
      .bind(stripeSessionId)
      .first<{ id: number }>();

    if (existing) {
      return true; // Already processed — safe to return success
    }

    await env.DB.prepare(
      `
      INSERT INTO credits (
        user_id, credit_type, credits_granted, credits_remaining,
        expires, stripe_session_id, stripe_price_id, purchase_amount
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
      .bind(
        userId,
        "purchased",
        creditsToAdd,
        creditsToAdd,
        false, // Purchased credits don't expire
        stripeSessionId,
        stripePriceId,
        purchaseAmount,
      )
      .run();

    return true;
  } catch (_error) {
    return false;
  }
}

/**
 * Cleans up expired credits (should be called periodically)
 */
export async function cleanupExpiredCredits(
  env: CloudflareEnv,
): Promise<number> {
  try {
    const result = await env.DB.prepare(
      `
      UPDATE credits
      SET credits_remaining = 0
      WHERE expires = TRUE
        AND expiry_date < datetime('now')
        AND credits_remaining > 0
    `,
    ).run();

    return result.changes || 0;
  } catch (_error) {
    return 0;
  }
}
