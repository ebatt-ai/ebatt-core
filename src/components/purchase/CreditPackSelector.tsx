"use client";

import { Loader2 } from "lucide-react";
import { CREDIT_PACKS } from "@/lib/credits/types";

interface CreditPackSelectorProps {
  onSelectPack: (packId: string) => void;
  isLoading: boolean;
  loadingPackId: string | null;
  currentCredits: number;
}

const PACK_ORDER = ["single", "starter", "professional", "enterprise"] as const;

const SINGLE_PRICE_CENTS = CREDIT_PACKS.single.per_report_cost;

function savingsPercent(perReportCost: number): number {
  return Math.round((1 - perReportCost / SINGLE_PRICE_CENTS) * 100);
}

export function CreditPackSelector({
  onSelectPack,
  isLoading,
  loadingPackId,
  currentCredits,
}: CreditPackSelectorProps) {
  return (
    <div className="space-y-3">
      <div className="text-center mb-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Get Professional Reports
        </h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          You have {currentCredits} credit{currentCredits !== 1 ? "s" : ""} remaining
        </p>
      </div>

      {PACK_ORDER.map((packId) => {
        const pack = CREDIT_PACKS[packId];
        const priceDisplay = (pack.price_cents / 100).toFixed(0);
        const perReport = (pack.per_report_cost / 100).toFixed(2);
        const isBestValue = packId === "professional";
        const isSingle = packId === "single";
        const isThisLoading = isLoading && loadingPackId === packId;
        const savings = isSingle ? 0 : savingsPercent(pack.per_report_cost);

        return (
          <button
            key={packId}
            onClick={() => onSelectPack(packId)}
            disabled={isLoading}
            className={`
              relative w-full text-left border rounded-lg p-4 transition-all
              ${isBestValue
                ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30"
                : "border-gray-200 dark:border-gray-600 hover:border-blue-300 dark:hover:border-blue-500 hover:bg-gray-50 dark:hover:bg-gray-700/50"
              }
              disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer
            `}
          >
            {isBestValue && (
              <span className="absolute -top-2.5 left-4 px-2 py-0.5 text-xs font-semibold bg-blue-600 text-white rounded">
                BEST VALUE
              </span>
            )}

            <div className="flex items-center justify-between">
              <div className="flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold text-gray-900 dark:text-gray-100">
                    {isSingle ? "1 Report" : `${pack.credits} Credits`}
                  </span>
                  {!isSingle && (
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      ${perReport}/report
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
                  {isSingle
                    ? "One professional PDF — no watermark, ready for submittals"
                    : `Save ${savings}% per report vs. single purchase`}
                </p>
              </div>

              <span
                className="ml-4 px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-2 min-w-[100px] justify-center bg-blue-600 text-white"
              >
                {isThisLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  `$${priceDisplay}`
                )}
              </span>
            </div>
          </button>
        );
      })}

      <p className="text-xs text-gray-500 dark:text-gray-400 text-center mt-3">
        Credits never expire. Use on either calculator. Secure payment via Stripe.
      </p>
    </div>
  );
}

export default CreditPackSelector;
