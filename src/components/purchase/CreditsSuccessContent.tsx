"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2,
  Loader2,
  ArrowRight,
  HelpCircle,
  CreditCard,
} from "lucide-react";

type PageState = "loading" | "success" | "processing" | "error" | "no-session";

interface CreditPurchaseDetails {
  packId: string;
  creditsGranted: number;
  amountPaid: number;
  customerEmail: string | null;
}

export default function CreditsSuccessContent() {
  return (
    <Suspense fallback={<LoadingState />}>
      <CreditsSuccessInner />
    </Suspense>
  );
}

function CreditsSuccessInner() {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get("session_id");

  const [pageState, setPageState] = useState<PageState>(
    sessionId ? "loading" : "no-session",
  );
  const [purchase, setPurchase] = useState<CreditPurchaseDetails | null>(null);
  const [creditBalance, setCreditBalance] = useState<number | null>(null);

  useEffect(() => {
    if (!sessionId) return;

    async function verifyAndFetchBalance() {
      try {
        // Verify the checkout session
        const verifyRes = await fetch(
          `/api/checkout/verify?session_id=${encodeURIComponent(sessionId!)}`,
        );
        const verifyData = await verifyRes.json();

        if (!verifyData.success) {
          setPageState("error");
          return;
        }

        if (verifyData.purchaseType === "credit_pack") {
          setPurchase({
            packId: verifyData.packId || "",
            creditsGranted: verifyData.creditsGranted || 0,
            amountPaid: verifyData.amountTotal || 0,
            customerEmail: verifyData.customerEmail,
          });
        }

        // Fetch updated credit balance (with cache-buster)
        const balanceRes = await fetch(
          `/api/credits/balance?_=${Date.now()}`,
          { cache: "no-store" },
        );
        const balanceData = await balanceRes.json();

        if (balanceData.success) {
          setCreditBalance(balanceData.balance.total_credits);
        }

        setPageState(
          verifyData.paymentStatus === "paid" ? "success" : "processing",
        );
      } catch {
        setPageState("error");
      }
    }

    verifyAndFetchBalance();
  }, [sessionId]);

  if (pageState === "no-session") return <GenericSuccess />;
  if (pageState === "loading") return <LoadingState />;
  if (pageState === "error") return <GenericSuccess />;

  return (
    <VerifiedCreditSuccess
      purchase={purchase}
      creditBalance={creditBalance}
      isProcessing={pageState === "processing"}
    />
  );
}

function VerifiedCreditSuccess({
  purchase,
  creditBalance,
  isProcessing,
}: {
  purchase: CreditPurchaseDetails | null;
  creditBalance: number | null;
  isProcessing: boolean;
}) {
  const amount = purchase?.amountPaid
    ? `$${(purchase.amountPaid / 100).toFixed(2)}`
    : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Header />

      <main className="container mx-auto px-6 py-16 max-w-2xl">
        {/* Success Banner */}
        <div className="text-center mb-10">
          <CheckCircle2 className="w-16 h-16 text-green-400 mx-auto mb-4" />
          <h1 className="text-3xl font-bold text-slate-100 mb-3">
            {isProcessing ? "Payment Received" : "Credits Added"}
          </h1>
          <p className="text-slate-400 text-lg">
            {isProcessing
              ? "Your payment has been received. Credits are being added to your account."
              : "Your credits are ready to use."}
          </p>
        </div>

        {/* Purchase Details */}
        <div className="bg-slate-900 border border-slate-800 rounded-lg p-6 mb-8">
          <h2 className="text-lg font-semibold text-slate-200 mb-4">
            Purchase Details
          </h2>
          <table className="w-full">
            <tbody className="divide-y divide-slate-800">
              {purchase?.creditsGranted ? (
                <DetailRow
                  label="Credits Added"
                  value={`${purchase.creditsGranted} credits`}
                />
              ) : null}
              {creditBalance !== null && (
                <DetailRow
                  label="New Balance"
                  value={`${creditBalance} credits`}
                  highlight
                />
              )}
              {amount && <DetailRow label="Amount Paid" value={amount} />}
              {purchase?.customerEmail && (
                <DetailRow label="Email" value={purchase.customerEmail} />
              )}
            </tbody>
          </table>
        </div>

        {/* Credit Balance Card */}
        {creditBalance !== null && (
          <div className="bg-blue-950/30 border border-blue-900/50 rounded-lg p-6 mb-8">
            <div className="flex items-center gap-4">
              <CreditCard className="w-8 h-8 text-blue-400 flex-shrink-0" />
              <div>
                <p className="text-slate-200 font-medium">
                  Your Credit Balance
                </p>
                <p className="text-3xl font-bold text-blue-400">
                  {creditBalance}
                </p>
                <p className="text-slate-400 text-sm">
                  credits available for professional reports
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center mb-12">
          <Link
            href="/tools"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
          >
            Return to Calculator
            <ArrowRight className="w-5 h-5" />
          </Link>
        </div>

        {/* Help */}
        <div className="text-center">
          <p className="text-slate-500 text-sm">
            <HelpCircle className="w-4 h-4 inline mr-1" />
            Need help?{" "}
            <Link href="/contact" className="text-blue-400 hover:text-blue-300">
              Contact support
            </Link>{" "}
            or email support@ebatt.ai
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}

function GenericSuccess() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Header />
      <main className="container mx-auto px-6 py-16 max-w-2xl">
        <div className="text-center mb-10">
          <CheckCircle2 className="w-16 h-16 text-green-400 mx-auto mb-4" />
          <h1 className="text-3xl font-bold text-slate-100 mb-3">
            Thank You for Your Purchase
          </h1>
          <p className="text-slate-400 text-lg">
            Your payment has been received. Credits will be added to your
            account shortly.
          </p>
        </div>

        <div className="text-center">
          <Link
            href="/tools"
            className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
          >
            Return to Calculator
            <ArrowRight className="w-5 h-5" />
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function LoadingState() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Header />
      <main className="container mx-auto px-6 py-16 max-w-2xl text-center">
        <Loader2 className="w-12 h-12 text-blue-400 mx-auto mb-4 animate-spin" />
        <h1 className="text-2xl font-bold text-slate-100 mb-2">
          Confirming Your Purchase
        </h1>
        <p className="text-slate-400">
          Please wait while we verify your payment...
        </p>
      </main>
      <Footer />
    </div>
  );
}

function Header() {
  return (
    <header className="border-b border-slate-800 bg-slate-900/50">
      <div className="container mx-auto px-6 py-6">
        <Link href="/" className="text-xl font-bold text-blue-400">
          eBatt.ai
        </Link>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="border-t border-slate-800 mt-16">
      <div className="container mx-auto px-6 py-6 text-center text-slate-500 text-sm">
        <a href="https://ebatt.ai" className="hover:text-slate-400">
          eBatt.ai
        </a>{" "}
        — Professional Battery Engineering Tools
      </div>
    </footer>
  );
}

function DetailRow({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <tr>
      <td className="py-3 text-slate-400 text-sm">{label}</td>
      <td
        className={`py-3 text-sm text-right ${highlight ? "text-green-400 font-semibold" : "text-slate-200"}`}
      >
        {value}
      </td>
    </tr>
  );
}
