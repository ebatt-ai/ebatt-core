/**
 * What the calculators cost, in one sentence, for every page's structured data
 * (EBATT-796, first-traffic-2026-11 item M2, owner ruling OD-2).
 *
 * Both numbers come from the constants the product enforces, so the copy moves with a change
 * to the anonymous allowance or to the cheapest credit pack:
 *   - ANON_CALC_FREE_USES is the contractual free-use count (src/lib/quota/anon-calc-quota.ts);
 *   - CREDIT_COSTS.submission_pdf is the credit a submission report costs;
 *   - CREDIT_PACKS.single is the cheapest way to buy one (src/lib/credits/types.ts).
 * The sentence is shared by both calculators, so the unit test pins that the hydrogen scope's
 * allowance still equals the IEEE 485 one.
 */
import { CREDIT_COSTS, CREDIT_PACKS } from "@/lib/credits/types";
import { ANON_CALC_FREE_USES } from "@/lib/quota/anon-calc-quota";
import { ORGANIZATION_ID, SITE_ORIGIN } from "./schema";

const CENTS_PER_DOLLAR = 100;

/** 1-10 as English words. The offer sentence spells both counts out (amendment A1). */
export const NUMBER_WORDS: Readonly<Record<number, string>> = {
  1: "one",
  2: "two",
  3: "three",
  4: "four",
  5: "five",
  6: "six",
  7: "seven",
  8: "eight",
  9: "nine",
  10: "ten",
};

/** `n` as a word; throws outside 1-10 rather than silently falling back to digits. */
function numberWord(n: number, what: string): string {
  const word = NUMBER_WORDS[n];
  if (!word) {
    throw new Error(`calculatorOfferDescription: ${what} is ${n}, outside NUMBER_WORDS (1-10)`);
  }
  return word;
}

/** A price from cents, with cents shown only when the price has them. */
function usdFromCents(cents: number): string {
  const whole = cents / CENTS_PER_DOLLAR;
  return cents % CENTS_PER_DOLLAR === 0 ? `US$${whole}` : `US$${whole.toFixed(2)}`;
}

/**
 * The owner-approved sentence (OD-2, amendment A1): what is free, that signing up is free, and
 * what is paid. "from" is the cheapest pack; one pack buys one report (pinned by the unit test).
 */
export function calculatorOfferDescription(): string {
  const reportCredits = CREDIT_COSTS.submission_pdf;
  const entryPack = CREDIT_PACKS.single;
  const freeWord = numberWord(ANON_CALC_FREE_USES, "ANON_CALC_FREE_USES");
  const creditWord = numberWord(reportCredits, "CREDIT_COSTS.submission_pdf");
  const plural = reportCredits === 1 ? "credit" : "credits";
  return (
    `Calculators are free: ${freeWord} calculations without an account, ` +
    `then a free sign-up. Submission reports cost ${creditWord} ${plural}, ` +
    `from ${usdFromCents(entryPack.price_cents)}.`
  );
}

/** The home page's SoftwareApplication node, moved from src/app/LegacyHomePage.tsx. It joins the home page's `@graph` (EBATT-999). Only offers.description changes. */
export const homepageJsonLd = {
  "@type": "SoftwareApplication",
  "@id": `${SITE_ORIGIN}/#software`,
  name: "eBatt.ai",
  applicationCategory: "EngineeringApplication",
  operatingSystem: "Web",
  description:
    "The world's first AI-powered battery quote engine. Size, select, and procure industrial battery systems with IEEE 485 and EN 50272-2 compliance.",
  url: SITE_ORIGIN,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
    description: calculatorOfferDescription(),
  },
  creator: { "@id": ORGANIZATION_ID },
};
