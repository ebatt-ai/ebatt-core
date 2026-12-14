import type { Metadata } from "next";
import Link from "next/link";
import { XCircle, ArrowLeft, HelpCircle } from "lucide-react";
import { pageMetadata } from "@/lib/seo/metadata";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Payment Cancelled | eBatt.ai",
    description: "Your payment was cancelled. No charge was made.",
    index: false,
  });
}

export default function CancelPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="container mx-auto px-6 py-6">
          <Link href="/" className="text-xl font-bold text-blue-400">
            eBatt.ai
          </Link>
        </div>
      </header>

      {/* Content */}
      <main className="container mx-auto px-6 py-16 max-w-2xl">
        {/* Cancel Banner */}
        <div className="text-center mb-12">
          <XCircle className="w-16 h-16 text-slate-400 mx-auto mb-4" />
          <h1 className="text-3xl font-bold text-slate-100 mb-3">
            Payment Cancelled
          </h1>
          <p className="text-slate-400 text-lg">
            Your payment was not processed and no charge was made to your
            account.
          </p>
        </div>

        {/* Return Button */}
        <div className="text-center mb-16">
          <Link
            href="/tools"
            className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
            Return to Calculator
          </Link>
        </div>

        {/* FAQ */}
        <div className="bg-slate-900 border border-slate-800 rounded-lg p-8">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-200 mb-6">
            <HelpCircle className="w-5 h-5 text-blue-400" />
            Frequently Asked Questions
          </h2>

          <div className="space-y-6">
            <div>
              <h3 className="text-slate-200 font-medium mb-1">
                Why was I redirected here?
              </h3>
              <p className="text-slate-400 text-sm">
                You either clicked &quot;Back&quot; during checkout or the
                payment session expired. This is normal and no action is needed.
              </p>
            </div>

            <div>
              <h3 className="text-slate-200 font-medium mb-1">
                Will I be charged?
              </h3>
              <p className="text-slate-400 text-sm">
                No. Cancelled checkouts are never charged. If you see a pending
                authorization on your statement, it will be released
                automatically within 1-2 business days.
              </p>
            </div>

            <div>
              <h3 className="text-slate-200 font-medium mb-1">
                Can I try again?
              </h3>
              <p className="text-slate-400 text-sm">
                Yes. Return to the calculator, run your calculation, and click
                &quot;Download PDF Report&quot; to start a new checkout.
              </p>
            </div>

            <div>
              <h3 className="text-slate-200 font-medium mb-1">Need help?</h3>
              <p className="text-slate-400 text-sm">
                Visit our{" "}
                <Link
                  href="/contact"
                  className="text-blue-400 hover:text-blue-300"
                >
                  contact page
                </Link>{" "}
                or email support@ebatt.ai.
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-800 mt-16">
        <div className="container mx-auto px-6 py-6 text-center text-slate-500 text-sm">
          <a href="https://ebatt.ai" className="hover:text-slate-400">
            eBatt.ai
          </a>{" "}
          — Professional Battery Engineering Tools
        </div>
      </footer>
    </div>
  );
}
