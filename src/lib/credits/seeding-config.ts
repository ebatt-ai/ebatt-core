/**
 * OD-14 seeding-window values (EBATT-677 Sprint 5, R1 fallback).
 *
 * `schema/config.json` `$defs.seeding` is the documented source of truth. These
 * three values are mirrored here as plain constants so the Worker bundle does
 * not carry the whole 158 KB config document: importing it grew the gzip upload
 * by ~27 KB (measured, `wrangler deploy --dry-run`, EBATT-677 Sprint 5).
 *
 * `src/__tests__/credits/seeding-window.test.ts` case 1 reads `schema/config.json`
 * and fails if this copy and the schema ever disagree, so an edit to either side
 * must land in the same commit.
 */
export const SEEDING_VALUES = {
  endsOn: "2027-03-31",
  maxActivePublishers: 50,
  inWindowStarterGrant: 10,
} as const;
