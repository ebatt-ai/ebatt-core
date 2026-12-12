// EBATT-889 AD_S1 (Sprint 2) — the six refusal checks, in `REFUSAL_CODES` order.
// Every refusal that currently holds is returned, so the operator sees all of them.
// Each detail is a fixed string: no email, name or id is ever interpolated.
import type { D1Database } from "@/lib/cloudflare-types";
import { orgHasRegistryPresence } from "@/lib/products/queries";
import type { DeletionScope, Refusal, RefusalCode, TargetAccount } from "./types";
import { OVERRIDABLE_REFUSALS } from "./types";

export const DETAILS: Record<RefusalCode, string> = {
  staff: "account is operator staff or a catalogue reviewer",
  already_deleted: "account is already deleted",
  last_owner: "account is the last owner of a business organisation",
  personal_org_in_trade: "personal organisation is a trading vendor or publisher",
  open_paid_order: "account has an open paid design-review order",
  unspent_credits: "account has unspent purchased credits",
  last_vendor_admin: "vendor user is the last admin of a manufacturer with open quote responses",
};

const STAFF_MEMBERSHIP_SQL =
  "SELECT 1 FROM memberships WHERE user_id = ?1 AND org_id = 'org_ebatt' LIMIT 1";
const STAFF_REVIEWER_SQL = "SELECT 1 FROM catalogue_reviews WHERE reviewer_user_id = ?1 LIMIT 1";

const LAST_OWNER_SQL = `SELECT 1 FROM memberships m
  JOIN organisations o ON o.id = m.org_id
 WHERE m.user_id = ?1 AND m.role = 'owner' AND o.kind = 'business'
   AND (SELECT COUNT(*) FROM memberships m2 WHERE m2.org_id = m.org_id) > 1
   AND NOT EXISTS (SELECT 1 FROM memberships m3
                    WHERE m3.org_id = m.org_id AND m3.role = 'owner' AND m3.user_id <> ?1)
 LIMIT 1`;

const PERSONAL_ORG_IN_TRADE_SQL = `SELECT 1 WHERE EXISTS (SELECT 1 FROM tenants t WHERE t.owner_org_id = ?1)
   OR EXISTS (SELECT 1 FROM manufacturers mf WHERE mf.org_id = ?1)
   OR EXISTS (SELECT 1 FROM dc_systems d WHERE d.publisher_org_id = ?1)
 LIMIT 1`;

const OPEN_PAID_ORDER_SQL = `SELECT 1 FROM design_review_orders
 WHERE user_id = ?1 AND status IN ('requested','accepted','in_review')
 LIMIT 1`;

const UNSPENT_CREDITS_SQL = `SELECT 1 FROM credits
 WHERE user_id = ?1 AND credit_type = 'purchased' AND credits_remaining > 0
   AND (expiry_date IS NULL OR expiry_date > datetime('now'))
 LIMIT 1`;

/**
 * Returns every refusal that holds for the target, in `REFUSAL_CODES` order. The
 * `overridable` flag comes from `OVERRIDABLE_REFUSALS`, the single source Sprint 4 trusts.
 */
export async function collectRefusals(
  db: D1Database,
  scope: DeletionScope,
  account: TargetAccount,
): Promise<Refusal[]> {
  const exists = async (sql: string, ...binds: unknown[]): Promise<boolean> =>
    Boolean(await db.prepare(sql).bind(...binds).first());

  const isStaff =
    account.role === "admin" ||
    account.role === "super_admin" ||
    (await exists(STAFF_MEMBERSHIP_SQL, scope.userId)) ||
    (await exists(STAFF_REVIEWER_SQL, scope.userId));

  // Products and brands are registry tables: their read lives in src/lib/products/queries.ts
  // (products-sql-confinement.test.ts), not in this module's own SQL.
  const personalOrgInTrade =
    (await exists(PERSONAL_ORG_IN_TRADE_SQL, scope.personalOrgId)) ||
    (await orgHasRegistryPresence(db, scope.personalOrgId));

  const checks: Array<[RefusalCode, boolean]> = [
    ["staff", isStaff],
    ["already_deleted", account.status === "deleted"],
    ["last_owner", await exists(LAST_OWNER_SQL, scope.userId)],
    ["personal_org_in_trade", personalOrgInTrade],
    ["open_paid_order", await exists(OPEN_PAID_ORDER_SQL, scope.userId)],
    ["unspent_credits", await exists(UNSPENT_CREDITS_SQL, scope.userId)],
  ];

  return checks
    .filter(([, holds]) => holds)
    .map(([code]) => ({ code, overridable: OVERRIDABLE_REFUSALS.has(code), detail: DETAILS[code] }));
}
