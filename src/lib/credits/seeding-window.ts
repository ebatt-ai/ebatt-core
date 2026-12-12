/**
 * OD-14 publisher seeding window (08 §3.4), EBATT-677 Sprint 4.
 *
 * A vendor approved while the window is open receives `inWindowStarterGrant`
 * promotional lead credits instead of `CREDIT_COSTS.vendor_lead_starter_grant`.
 * The active-publisher count is live with no latch: if the count falls back
 * below `maxActivePublishers` before `endsOn`, the in-window grant resumes.
 *
 * `schema/config.json` `$defs.seeding` is the documented source. The three values
 * are mirrored in `./seeding-config.ts` instead of importing the 158 KB document:
 * the import grew the Worker gzip upload by ~27 KB (measured, R1 fallback,
 * EBATT-677 Sprint 5), and `seeding-window.test.ts` case 1 keeps the mirror equal
 * to the schema. This module is `server-only`; nothing client-side needs it.
 */
import "server-only";
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { SEEDING_VALUES } from "./seeding-config";
import { CREDIT_COSTS } from "./types";

export interface SeedingWindowConfig {
  /** Last open UTC day, "YYYY-MM-DD". */
  endsOn: string;
  maxActivePublishers: number;
  inWindowStarterGrant: number;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Values from `schema/config.json` `$defs.seeding` (OD-14), mirrored in seeding-config.ts. */
export const SEEDING_WINDOW: SeedingWindowConfig = {
  endsOn: SEEDING_VALUES.endsOn,
  maxActivePublishers: SEEDING_VALUES.maxActivePublishers,
  inWindowStarterGrant: SEEDING_VALUES.inWindowStarterGrant,
};

/**
 * Fail closed on a malformed config: a bad edit must break the import rather
 * than grant `NaN` credits at approval time.
 */
function assertSeedingConfig(window: SeedingWindowConfig): void {
  if (!ISO_DAY.test(window.endsOn)) {
    throw new Error(`schema/config.json seeding.endsOn is not YYYY-MM-DD: ${window.endsOn}`);
  }
  const parsed = new Date(`${window.endsOn}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== window.endsOn) {
    throw new Error(`schema/config.json seeding.endsOn is not a real date: ${window.endsOn}`);
  }
  for (const key of ["maxActivePublishers", "inWindowStarterGrant"] as const) {
    const value = window[key];
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(
        `schema/config.json seeding.${key} is not a positive integer: ${String(value)}`,
      );
    }
  }
}

assertSeedingConfig(SEEDING_WINDOW);

/**
 * Open while today's UTC day is `<= endsOn`. Zero-padded ISO days compare
 * correctly as strings, and this half never touches the database.
 */
export function isSeedingDateOpen(
  now: Date,
  window: SeedingWindowConfig = SEEDING_WINDOW,
): boolean {
  return now.toISOString().slice(0, 10) <= window.endsOn;
}

/**
 * Open while today's UTC day is `<= endsOn` AND `activePublishers` is below
 * `maxActivePublishers`. Live count, no latch: 50 closes it, and 49 again
 * before `endsOn` re-opens it.
 */
export function isSeedingWindowOpen(
  now: Date,
  activePublishers: number,
  window: SeedingWindowConfig = SEEDING_WINDOW,
): boolean {
  return isSeedingDateOpen(now, window) && activePublishers < window.maxActivePublishers;
}

/**
 * `inWindowStarterGrant` inside the window, else
 * `CREDIT_COSTS.vendor_lead_starter_grant` (3).
 */
export function starterGrantAmount(
  now: Date,
  activePublishers: number,
  window: SeedingWindowConfig = SEEDING_WINDOW,
): number {
  return isSeedingWindowOpen(now, activePublishers, window)
    ? window.inWindowStarterGrant
    : CREDIT_COSTS.vendor_lead_starter_grant;
}

/**
 * 08 §3.4 "active publisher": an org with at least one published standard
 * system. DC rows are the only standard systems today. The join and status
 * filters mirror `prefilterCandidateDcSystems` (`dc-systems/queries.ts`), so
 * only publishers `/recommend` can actually serve are counted; the custodian
 * (`org_ebatt`) is excluded.
 */
export const ACTIVE_PUBLISHERS_SQL =
  "SELECT COUNT(DISTINCT d.publisher_org_id) AS count FROM dc_systems d " +
  "JOIN organisations o ON o.id = d.publisher_org_id " +
  "WHERE d.status = 'published' AND o.status = 'active' AND d.publisher_org_id <> ?";

/**
 * Live active-publisher count. Errors propagate: the caller's `catch` owns the
 * best-effort grant contract (EBATT-677 Sprint 5).
 */
export async function countActivePublishers(db: D1Database): Promise<number> {
  const row = await db
    .prepare(ACTIVE_PUBLISHERS_SQL)
    .bind(OPERATOR_ORG_ID)
    .first<{ count: number | string }>();
  return row ? Number(row.count) : 0;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * `"2027-03-31"` → `"31 March 2027"`, with no `Intl` or locale dependence so
 * the prerendered pricing sentence is stable.
 */
export function formatSeedingEndsOn(endsOn: string = SEEDING_WINDOW.endsOn): string {
  if (!ISO_DAY.test(endsOn)) {
    throw new Error(`seeding.endsOn is not YYYY-MM-DD: ${endsOn}`);
  }
  const [year, month, day] = endsOn.split("-");
  const monthName = MONTHS[Number(month) - 1];
  if (!monthName) {
    throw new Error(`seeding.endsOn has an invalid month: ${endsOn}`);
  }
  return `${Number(day)} ${monthName} ${year}`;
}
