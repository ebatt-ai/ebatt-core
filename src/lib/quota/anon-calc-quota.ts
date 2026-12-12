/**
 * Durable, server-side free-use quota for anonymous calculator computes
 * (EBATT-363). Table created by migration 0073_anon-calc-quota.sql.
 *
 * Raw SQL with parameter binding — no ORM, matching src/lib/api-keys/queries.ts.
 * This is a plain D1 helper consumed by a route, so it deliberately does NOT
 * import "server-only".
 */
import type { D1Database } from "@/lib/cloudflare-types";

/**
 * Quota scopes. One row per (anon_id, scope), so each scope gets its own
 * independent budget:
 *
 * - `ieee485` — POST /api/v1/calculate/ieee485 (EBATT-363).
 * - `spatial` — POST /api/v1/spatial/optimize, the Design Studio layout
 *   optimizer (EBATT-386). `/api/v1/racks/optimize` is anon-allowed but
 *   deliberately UNMETERED, because one rack-mode "Generate Layout" click
 *   issues racks/optimize then spatial/optimize — metering both would bill one
 *   user action twice.
 * - `h2venting` — POST /api/v1/calculate/h2-venting, the EN 50272-2 hydrogen
 *   venting calculator (EBATT-478). Added together with its consumer in the
 *   same commit: widening this union ahead of a route that spends it would be
 *   a claim with no matching effect.
 * - `equipmentrack` — POST /api/v1/equipment-racks/optimize, the RU-slotting
 *   rack elevation engine (EBATT-582, owner decision D3). Added in the same commit
 *   as its consumer, per the rule above.
 * - `raps` — POST /api/v1/calculate/raps, the ADR-078 CYC-1 cycling-duty
 *   calculator (EBATT-941). Added in the same commit as its consumer, per the
 *   rule above.
 * - `ups` — POST /api/v1/calculate/ups, the UPS-1 duty lookup (EBATT-943). The
 *   binding Operator amendments (SPEC lines 978-979) place this scope one sprint
 *   before its Sprint 5 consumer.
 */
export type AnonCalcScope =
  | "ieee485"
  | "spatial"
  | "h2venting"
  | "equipmentrack"
  | "raps"
  | "ups";

/**
 * Free uses per scope. The `scope` parameter selects the quota ROW; this table
 * selects the ALLOWANCE that row is compared against, so the two calculators
 * can diverge without one silently changing the other.
 *
 * `ieee485: 3` is contractual — it is the number the marketing copy promises
 * (calc-gate.ts:9, src/app/tools/ieee-485-battery-sizing/page.tsx:12 "Free for
 * 3 uses.") and it reaches user-visible 429 copy via ANON_CALC_FREE_USES below.
 * Do not change it without changing that copy.
 *
 * `spatial: 3` is an INHERITED PLACEHOLDER, not a derived number — it was
 * copied from the IEEE 485 calculator's marketing figure, and the Design Studio
 * is a heavier, more commercially valuable tool. Changing this one integer is
 * the whole cost of choosing a different allowance for it.
 *
 * `h2venting: 3` is contractual on the same footing as `ieee485: 3`, NOT an
 * inherited placeholder: it is the number the hydrogen venting calculator's own
 * UI already promises (calc-gate.ts:9 `MAX_FREE_USES = 3`, reached via
 * useH2VentingCalculatorState.ts). Do not change it without changing that copy
 * (EBATT-478).
 *
 * `equipmentrack: 3` is an INHERITED PLACEHOLDER on the same footing as
 * `spatial: 3`: no UI promises a number for it yet. Changing this one integer is
 * the whole cost of choosing a different allowance.
 *
 * `raps: 3` is also an INHERITED PLACEHOLDER (EBATT-941): no UI promises a
 * number for the CYC-1 calculator yet. Changing this one integer is the whole
 * cost of choosing a different allowance.
 */
export const ANON_CALC_FREE_USES_BY_SCOPE: Record<AnonCalcScope, number> = {
  ieee485: 3,
  spatial: 3,
  h2venting: 3,
  equipmentrack: 3,
  raps: 3,
  ups: 3,
};

/**
 * IEEE 485's free-use count. Derived from the table above rather than declared
 * independently so the two cannot drift. Kept exported and unchanged at 3: it
 * is imported by ieee485/route.ts and interpolated into user-visible 429 copy.
 *
 * New routes must read the verdict's `limit` field instead of this constant —
 * that is what makes the X-Anon-Quota-Limit header true per scope.
 */
export const ANON_CALC_FREE_USES = ANON_CALC_FREE_USES_BY_SCOPE.ieee485;

export interface AnonQuotaVerdict {
  /** true when this call is inside the free allowance. */
  allowed: boolean;
  /** Count AFTER this call was recorded (monotone; may exceed the limit). */
  used: number;
  /** Remaining free uses, floored at 0. */
  remaining: number;
  limit: number;
}

/**
 * Atomically record one anonymous compute and report whether it was inside the
 * allowance.
 *
 * The counter increments even on the rejected 4th call, so `calc_count` climbs
 * past the limit. That is intentional and must not be "fixed": a
 * single-statement atomic UPSERT has no check-then-write race, whereas a
 * `WHERE calc_count < ANON_CALC_FREE_USES` guard would make "no row returned"
 * ambiguous between *insert happened* and *limit reached*. The monotone
 * overshoot is harmless because `allowed` is a pure comparison and never flips
 * back to true.
 *
 * @param db      D1 binding (`env.DB`).
 * @param anonId  UUID v4 from the `ebatt_anon_sid` cookie.
 * @param scope   Which calculator's budget this call spends.
 */
export async function consumeAnonCalcQuota(
  db: D1Database,
  anonId: string,
  scope: AnonCalcScope,
): Promise<AnonQuotaVerdict> {
  const row = await db
    .prepare(
      `INSERT INTO anon_calc_quota (anon_id, scope, calc_count, first_seen_at, last_seen_at)
       VALUES (?, ?, 1, unixepoch(), unixepoch())
       ON CONFLICT(anon_id, scope) DO UPDATE SET
         calc_count   = calc_count + 1,
         last_seen_at = unixepoch()
       RETURNING calc_count`,
    )
    .bind(anonId, scope)
    .first<{ calc_count: number }>();

  // A null row means the D1 driver gave us no RETURNING payload. The write
  // still happened, so treat it as this call's first use rather than throwing
  // and failing an otherwise valid compute.
  if (!row) {
    // We fail OPEN deliberately (spec §5 Sprint 1 case 6) — but a silent open
    // enforcement control is invisible, so make it loud. Structured console.*
    // is this repo's logging idiom (see ieee485/route.ts). No anon id is
    // logged: the table holds no PII and neither should the log line.
    console.warn(
      JSON.stringify({ event: "anon_calc_quota_null_payload", scope }),
    );
  }
  const used = row?.calc_count ?? 1;
  // Per-scope allowance. No `?? ANON_CALC_FREE_USES` fallback on purpose: both
  // call sites pass a compile-time literal, so an unknown scope is unreachable,
  // and a fallback would silently apply the wrong calculator's allowance.
  const limit = ANON_CALC_FREE_USES_BY_SCOPE[scope];

  return {
    allowed: used <= limit,
    used,
    remaining: Math.max(0, limit - used),
    limit,
  };
}
