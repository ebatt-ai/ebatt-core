"use client";

import { useState, useEffect } from "react";
import { CREDIT_PACKS } from "@/lib/credits/types";
import { isSafeReturnTo } from "@/lib/routing/return-to";

interface BalanceResponse {
  success?: boolean;
  balance?: { total_credits?: number };
  error?: string;
}

interface PurchaseResponse {
  success?: boolean;
  checkoutUrl?: string;
  sessionId?: string;
  error?: string;
}

export default function CreditsPageClient(): React.ReactElement {
  const [balance, setBalance] = useState<number | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [loadingPack, setLoadingPack] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadBalance(): Promise<void> {
      try {
        const res = await fetch("/api/credits/balance", {
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json()) as BalanceResponse;
        if (cancelled) return;
        if (!res.ok || !data.success) {
          setBalanceError("Could not load balance");
          setBalance(0);
          return;
        }
        setBalance(data.balance?.total_credits ?? 0);
      } catch {
        if (cancelled) return;
        setBalanceError("Could not load balance");
        setBalance(0);
      }
    }
    void loadBalance();
    return (): void => {
      cancelled = true;
    };
  }, []);

  // EBATT-338 Sprint 4 — client-only read of the `returnTo` deep-link param.
  // `window` is only defined after mount, so reading it inside useEffect avoids
  // an SSR crash and a hydration mismatch (server + first client render both show
  // no link). Reading here instead of via useSearchParams() also avoids forcing a
  // Suspense boundary. Off-origin values are rejected by isSafeReturnTo.
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("returnTo");
    if (raw && isSafeReturnTo(raw)) setReturnTo(raw);
  }, []);

  async function handleBuy(packId: string): Promise<void> {
    setLoadingPack(packId);
    setPurchaseError(null);
    try {
      const res = await fetch("/api/credits/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ packId }),
      });
      const data = (await res.json()) as PurchaseResponse;
      if (!res.ok || !data.success || !data.checkoutUrl) {
        setPurchaseError(data?.error ?? "Could not start checkout");
        setLoadingPack(null);
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setPurchaseError("Could not start checkout");
      setLoadingPack(null);
    }
  }

  const anyLoading = loadingPack !== null;

  return (
    <main className="min-h-screen bg-gray-900 text-white p-6">
      <div className="mx-auto max-w-4xl">
        {returnTo && (
          <a
            href={returnTo}
            data-testid="credits-return-link"
            className="mb-4 inline-block text-sm text-blue-400 hover:text-blue-300"
          >
            ← Back to your project
          </a>
        )}
        <h1 className="text-3xl font-bold mb-2">Buy Credits</h1>
        <p className="text-gray-300 mb-6">
          Credits unlock professional PDF reports and design-package
          deliverables.
        </p>

        <div className="mb-6 rounded-lg bg-gray-800 p-4">
          {balance === null ? (
            <p className="text-gray-400">Loading balance…</p>
          ) : (
            <p className="text-lg">
              Current balance: <strong>{balance} credits</strong>
            </p>
          )}
          {balanceError && (
            <p className="text-amber-400 mt-2" role="alert">
              {balanceError}
            </p>
          )}
        </div>

        {purchaseError && (
          <div
            className="mb-4 rounded-lg bg-red-900/40 border border-red-700 p-3 text-red-200"
            role="alert"
          >
            {purchaseError}
          </div>
        )}

        <p className="mb-4 text-sm text-gray-400">
          I use eBatt.ai for my business, and I agree to the{" "}
          <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline">
            Terms of Service
          </a>{" "}
          and have read the{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline">
            Privacy Policy
          </a>
        </p>

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(CREDIT_PACKS).map(([packId, pack]) => {
            const creditsLabel = `${pack.credits} credit${
              pack.credits === 1 ? "" : "s"
            }`;
            const priceLabel = `$${(pack.price_cents / 100).toFixed(2)}`;
            const perReportLabel = `$${(pack.per_report_cost / 100).toFixed(
              2,
            )}/report`;
            const isLoading = loadingPack === packId;
            return (
              <div
                key={packId}
                className="rounded-lg bg-gray-800 border border-gray-700 p-5 flex flex-col"
              >
                <h2 className="text-xl font-semibold mb-1">
                  {pack.description}
                </h2>
                <p className="text-gray-400 text-sm mb-3">{creditsLabel}</p>
                <p className="text-2xl font-bold mb-1">{priceLabel}</p>
                <p className="text-gray-400 text-sm mb-4">{perReportLabel}</p>
                <button
                  type="button"
                  onClick={() => void handleBuy(packId)}
                  disabled={anyLoading}
                  aria-label={`Buy ${pack.description}`}
                  className="mt-auto rounded-md bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed px-4 py-2 font-medium"
                >
                  {isLoading ? "Loading…" : "Buy"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
