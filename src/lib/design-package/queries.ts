/**
 * D1 CRUD for package_purchases table.
 * EBATT-053 Sprint 1: Design package payment gate.
 */
import { D1Database } from '@/lib/cloudflare-types';

export interface PackagePurchase {
  id: number;
  user_id: string;
  workflow_id: string;
  purchase_type: 'credits' | 'stripe_checkout';
  credits_deducted: number;
  stripe_session_id: string | null;
  amount_cents: number | null;
  purchased_at: string;
}

interface RecordPurchaseInput {
  userId: string;
  workflowId: string;
  purchaseType: 'credits' | 'stripe_checkout';
  creditsDeducted?: number;
  stripeSessionId?: string;
  amountCents?: number;
}

/**
 * Check if user has already purchased a design package for a workflow.
 * Used for idempotency — prevents double-charging.
 */
export async function hasPackagePurchase(
  db: D1Database,
  userId: string,
  workflowId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM package_purchases
       WHERE user_id = ? AND workflow_id = ?
       LIMIT 1`,
    )
    .bind(userId, workflowId)
    .first<{ id: number }>();

  return row !== null;
}

/**
 * Record a package purchase (credit deduction or Stripe checkout).
 * Stripe purchases include idempotency guard via unique stripe_session_id index.
 */
export async function recordPackagePurchase(
  db: D1Database,
  input: RecordPurchaseInput,
): Promise<number> {
  const result = await db
    .prepare(
      `INSERT INTO package_purchases
         (user_id, workflow_id, purchase_type, credits_deducted, stripe_session_id, amount_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.userId,
      input.workflowId,
      input.purchaseType,
      input.creditsDeducted ?? 0,
      input.stripeSessionId ?? null,
      input.amountCents ?? null,
    )
    .run();

  return result.meta.last_row_id as number;
}

/**
 * Get all package purchases for a user.
 */
export async function getUserPackagePurchases(
  db: D1Database,
  userId: string,
): Promise<PackagePurchase[]> {
  const results = await db
    .prepare(
      `SELECT id, user_id, workflow_id, purchase_type, credits_deducted,
              stripe_session_id, amount_cents, purchased_at
       FROM package_purchases
       WHERE user_id = ?
       ORDER BY purchased_at DESC`,
    )
    .bind(userId)
    .all();

  // D1 result rows have dynamic structure based on query
  return (results.results || []).map((row: any) => ({
    id: row.id as number,
    user_id: row.user_id as string,
    workflow_id: row.workflow_id as string,
    purchase_type: row.purchase_type as 'credits' | 'stripe_checkout',
    credits_deducted: row.credits_deducted as number,
    stripe_session_id: row.stripe_session_id as string | null,
    amount_cents: row.amount_cents as number | null,
    purchased_at: row.purchased_at as string,
  }));
}

/**
 * Check if a Stripe session has already been fulfilled.
 * Prevents duplicate fulfillment from webhook retries.
 */
export async function hasStripePurchase(
  db: D1Database,
  stripeSessionId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM package_purchases
       WHERE stripe_session_id = ?
       LIMIT 1`,
    )
    .bind(stripeSessionId)
    .first<{ id: number }>();

  return row !== null;
}
