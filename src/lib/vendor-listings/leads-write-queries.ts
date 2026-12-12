/**
 * D1 write helpers for vendor_leads (EBATT-229a Sprint 1).
 *
 * - `insertVendorLead` writes a new row with `unlocked_at = NULL` and the
 *   end-user's contact details serialised into `contact_details_json`.
 * - `unlockVendorLead` is the only path that reveals `contact_details_json`
 *   to a vendor. It runs an atomic 5-step flow: lookup → ownership check →
 *   already-unlocked check → atomic credit deduct (mirroring the pattern
 *   from `src/lib/credits/manager.ts:239-266`) → guarded UPDATE on
 *   `unlocked_at` (`WHERE id=? AND unlocked_at IS NULL` picks one winner of a
 *   concurrent unlock race; the loser refunds the credit it debited).
 *
 * Spec: docs/agent-comms/EBATT-229a/SPEC.md §2.3, §4.1, §8.1.A
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { CREDIT_COSTS } from "@/lib/credits/types";
import type {
  VendorLeadRow,
  VendorLeadTrigger,
  VendorContactPreference,
} from "./types";

interface CloudflareEnv {
  DB: D1Database;
}

export interface InsertVendorLeadParams {
  vendorId: number;
  userId: string | null;
  triggerType: VendorLeadTrigger;
  systemSpec: object;
  locationSummary: object;
  contactDetails: object;
  contactPreference?: VendorContactPreference;
}

/** Vendor-visible row WITH contact_details_json — only returned by unlockVendorLead. */
export type VendorLeadFull = VendorLeadRow;

export interface UnlockSuccess {
  ok: true;
  lead: VendorLeadFull;
  creditsRemaining: number;
}

export interface UnlockFailure {
  ok: false;
  reason:
    | "lead_not_found"
    | "wrong_vendor"
    | "already_unlocked"
    | "insufficient_credits";
}

export type UnlockResult = UnlockSuccess | UnlockFailure;

export async function insertVendorLead(
  db: D1Database,
  params: InsertVendorLeadParams,
): Promise<VendorLeadRow> {
  const id = crypto.randomUUID();
  const row = await db
    .prepare(
      `INSERT INTO vendor_leads
        (id, vendor_id, user_id, trigger_type, system_spec_json,
         location_summary_json, contact_details_json, contact_preference,
         status, unlocked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', NULL, unixepoch())
       RETURNING *`,
    )
    .bind(
      id,
      params.vendorId,
      params.userId,
      params.triggerType,
      JSON.stringify(params.systemSpec),
      JSON.stringify(params.locationSummary),
      JSON.stringify(params.contactDetails),
      params.contactPreference ?? null,
    )
    .first<VendorLeadRow>();
  if (!row) throw new Error("insertVendorLead: INSERT did not return a row");
  return row;
}

/**
 * Atomic vendor-lead unlock. Manufacturers spend `CREDIT_COSTS.vendor_lead_unlock`
 * credits to reveal a lead's contact details. The flow short-circuits on
 * lead_not_found / wrong_vendor / already_unlocked / insufficient_credits
 * before any side effect, then debits the credit and claims `unlocked_at`
 * with a guarded UPDATE (`WHERE … >=` / `IS NULL`); if the claim loses a
 * concurrent race the debit is refunded.
 *
 * NOTE on credit scoping: the `credits` table is `user_id`-scoped. Vendors
 * (manufacturers) do not have a first-class manufacturer_credits table on
 * this branch, so we look up credit rows by `user_id = String(manufacturerId)`
 * — i.e. the vendor's manufacturer_id stringified into the user_id column.
 * Operator-side credit grants for vendors must follow the same convention.
 * If a future spec introduces a dedicated manufacturer_credits surface, this
 * resolver becomes the single migration site.
 */
export async function unlockVendorLead(
  db: D1Database,
  env: CloudflareEnv,
  leadId: string,
  manufacturerId: number,
): Promise<UnlockResult> {
  const cost = CREDIT_COSTS.vendor_lead_unlock;
  const creditUserId = String(manufacturerId);

  // (1) SELECT the lead.
  const lead = await db
    .prepare(`SELECT * FROM vendor_leads WHERE id = ?`)
    .bind(leadId)
    .first<VendorLeadRow>();
  if (!lead) return { ok: false, reason: "lead_not_found" };

  // (2) Ownership check.
  if (lead.vendor_id !== manufacturerId) {
    return { ok: false, reason: "wrong_vendor" };
  }

  // (3) Already-unlocked pre-flight. Cheap but not race-proof: two concurrent
  // unlocks can both pass it and both debit. Step (5)'s guarded UPDATE picks
  // the single winner, and the loser refunds its debit.
  if (lead.unlocked_at != null) {
    return { ok: false, reason: "already_unlocked" };
  }

  // (4) Atomic credit deduct — mirrors src/lib/credits/manager.ts:239-266.
  const creditRow = await env.DB.prepare(
    `SELECT id, credits_remaining
       FROM credits
      WHERE user_id = ?
        AND credits_remaining >= ?
        AND (expires = FALSE OR expiry_date > datetime('now'))
      ORDER BY
        CASE WHEN expires = TRUE THEN expiry_date END ASC,
        granted_date ASC
      LIMIT 1`,
  )
    .bind(creditUserId, cost)
    .first<{ id: number; credits_remaining: number }>();
  if (!creditRow) return { ok: false, reason: "insufficient_credits" };

  const deduct = await env.DB.prepare(
    `UPDATE credits
        SET credits_used = credits_used + ?,
            credits_remaining = credits_remaining - ?,
            updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND credits_remaining >= ?`,
  )
    .bind(cost, cost, creditRow.id, cost)
    .run();
  if (!deduct.success || (deduct.meta?.changes ?? 0) === 0) {
    return { ok: false, reason: "insufficient_credits" };
  }

  // (5) Guarded UPDATE on unlocked_at — `IS NULL` keeps double-unlocks safe;
  // a caller that loses refunds the credit it debited in (4).
  const flip = await db
    .prepare(
      `UPDATE vendor_leads
          SET unlocked_at = unixepoch()
        WHERE id = ? AND unlocked_at IS NULL`,
    )
    .bind(leadId)
    .run();
  if (!flip.success || (flip.meta?.changes ?? 0) === 0) {
    await refundLostUnlockDebit(env, leadId, creditRow.id, cost);
    return { ok: false, reason: "already_unlocked" };
  }

  // Re-SELECT to return the row with unlocked_at populated.
  const fresh = await db
    .prepare(`SELECT * FROM vendor_leads WHERE id = ?`)
    .bind(leadId)
    .first<VendorLeadRow>();
  if (!fresh) {
    throw new Error("unlockVendorLead: lead vanished after unlock UPDATE");
  }

  return {
    ok: true,
    lead: fresh,
    creditsRemaining: creditRow.credits_remaining - cost,
  };
}

/**
 * Give back the credit a lost unlock race debited (EBATT-BUGFIX-189). Runs on
 * `env.DB`, the handle that ran the debit. Never throws: a failed refund is
 * logged (ids and cost only, no PII) and the caller still reports
 * already_unlocked.
 */
async function refundLostUnlockDebit(
  env: CloudflareEnv,
  leadId: string,
  creditRowId: number,
  cost: number,
): Promise<void> {
  try {
    const refund = await env.DB.prepare(
      `UPDATE credits
          SET credits_used = credits_used - ?,
              credits_remaining = credits_remaining + ?,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
    )
      .bind(cost, cost, creditRowId)
      .run();
    // No balance guard on this UPDATE, so 0 rows means the credit row is gone.
    if (!refund.success || (refund.meta?.changes ?? 0) === 0) {
      logRefundFailure(leadId, creditRowId, cost, "refund_update_changed_0_rows");
    }
  } catch (error) {
    logRefundFailure(
      leadId,
      creditRowId,
      cost,
      error instanceof Error ? error.message : "unknown",
    );
  }
}

function logRefundFailure(
  leadId: string,
  creditRowId: number,
  cost: number,
  error: string,
): void {
  console.error(
    JSON.stringify({
      event: "vendor_lead_unlock_refund_failed",
      leadId,
      creditRowId,
      cost,
      error,
    }),
  );
}
