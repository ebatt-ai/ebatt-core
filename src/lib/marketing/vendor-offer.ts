import "server-only";
import { SEEDING_WINDOW, formatSeedingEndsOn } from "@/lib/credits/seeding-window";
import { CREDIT_COSTS } from "@/lib/credits/types";

/** The `/pricing` vendors row price cell and the `/vendors` "What it costs" lead, word for word. */
export const VENDOR_TIER_PRICE_LABEL = "Free during beta";

/** A credit count as the pages word it; a cost of nothing reads "Free". */
function credits(count: number): string {
  return count === 0 ? "Free" : `${count} credit${count === 1 ? "" : "s"}`;
}

/**
 * The "Vendors and manufacturers" third cell on /pricing, and the "What it costs"
 * sentence on /vendors. Callers render it as one string; it is byte-identical to
 * what /pricing rendered on main@507f386f.
 */
export function vendorCostSentence(): string {
  return `Listing, RFQ responses, catalogue presence. Manufacturers approved by ${formatSeedingEndsOn()} (UTC), while fewer than ${SEEDING_WINDOW.maxActivePublishers} publishers are active, start with ${credits(SEEDING_WINDOW.inWindowStarterGrant)}; otherwise approved manufacturers start with ${CREDIT_COSTS.vendor_lead_starter_grant}. Unlocking a lead's contact details costs ${CREDIT_COSTS.vendor_lead_unlock}`;
}
