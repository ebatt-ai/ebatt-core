import { DESIGN_REVIEW_TERMS_VERSION } from "./terms";

export const REVIEWED_DESIGN_ENABLED_ENV = "REVIEWED_DESIGN_ENABLED";
export const REVIEWED_DESIGN_PRICE_MINOR_ENV = "REVIEWED_DESIGN_PRICE_MINOR";
export const DESIGN_REVIEW_CURRENCY = "USD" as const;

export type DesignReviewOfferReason = "switched_off" | "terms_draft" | "price_unset";

export interface DesignReviewOffer {
  onSale: boolean;
  reason: DesignReviewOfferReason | null;
  priceMinor: number | null;
  currency: typeof DESIGN_REVIEW_CURRENCY;
  termsVersion: string;
}

export interface DesignReviewOfferInput {
  enabled: boolean;
  priceRaw: string | undefined;
  termsVersion: string;
}

/** Pure, so tests exercise every combination without a Worker variable. */
export function evaluateDesignReviewOffer(input: DesignReviewOfferInput): DesignReviewOffer {
  const price =
    input.priceRaw !== undefined && /^[1-9][0-9]*$/.test(input.priceRaw)
      ? Number(input.priceRaw)
      : NaN;
  const priceMinor = Number.isSafeInteger(price) ? price : null;
  const reason: DesignReviewOfferReason | null = !input.enabled
    ? "switched_off"
    : input.termsVersion.startsWith("draft")
      ? "terms_draft"
      : priceMinor === null
        ? "price_unset"
        : null;
  return {
    onSale: reason === null,
    reason,
    priceMinor,
    currency: DESIGN_REVIEW_CURRENCY,
    termsVersion: input.termsVersion,
  };
}

/** Read at request time; absent means off. No committed default (the letter-switch pattern). */
export function getDesignReviewOffer(
  env: Record<string, string | undefined> = process.env,
): DesignReviewOffer {
  return evaluateDesignReviewOffer({
    enabled: env[REVIEWED_DESIGN_ENABLED_ENV] === "true",
    priceRaw: env[REVIEWED_DESIGN_PRICE_MINOR_ENV],
    termsVersion: DESIGN_REVIEW_TERMS_VERSION,
  });
}
