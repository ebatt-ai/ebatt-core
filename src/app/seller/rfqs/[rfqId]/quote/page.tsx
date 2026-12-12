import type { Metadata } from "next";
import VendorChargePanel from "@/components/engineering-charge/VendorChargePanel";
import SellerQuoteBuilder from "@/components/quotes/SellerQuoteBuilder";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Build a quote | eBatt.ai",
  description: "Build a generic quote from an RFQ routed to your organisation.",
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ rfqId: string }>;
}

export default async function SellerQuotePage({ params }: PageProps): Promise<React.ReactElement> {
  const { rfqId } = await params;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-semibold text-white">Build a quote</h1>
      <VendorChargePanel rfqId={rfqId} />
      <SellerQuoteBuilder rfqId={rfqId} />
    </main>
  );
}
