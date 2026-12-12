import "server-only";
import {
  SEEDING_WINDOW,
  formatSeedingEndsOn,
  isSeedingDateOpen,
  type SeedingWindowConfig,
} from "./seeding-window";
import { CREDIT_COSTS } from "./types";

/** Console copy for OD-14 (08 §3.4 "Wording"), rendered from config only. */
export interface SeedingCopy {
  headline: string;
  detail: string;
}

/**
 * Date half only: the active-publisher count is live and unlatched, so the copy
 * states the condition rather than a current open/closed verdict on it. Never
 * "free forever"; publishing is not charged anywhere today.
 */
export function buildSeedingCopy(now: Date, window: SeedingWindowConfig = SEEDING_WINDOW): SeedingCopy {
  const endsOn = formatSeedingEndsOn(window.endsOn);
  const base = CREDIT_COSTS.vendor_lead_starter_grant;
  if (!isSeedingDateOpen(now, window)) {
    return {
      headline: `The launch window ended on ${endsOn}.`,
      detail:
        `Publishing is not charged; any future pricing is a separate decision. ` +
        `A newly approved vendor receives ${base} promotional lead credits.`,
    };
  }
  const max = window.maxActivePublishers;
  return {
    headline: `Free during launch, until ${endsOn} at the latest.`,
    detail:
      `While fewer than ${max} publishers are active, a newly approved vendor receives ` +
      `${window.inWindowStarterGrant} promotional lead credits instead of ${base}. ` +
      `The count is live: if it falls back below ${max} before ${endsOn}, the higher grant applies again.`,
  };
}
