import type { Metadata } from "next";
import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";
import BuyerQuoteView from "@/components/quotes/BuyerQuoteView";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "Quote Details | eBatt.ai",
  description: "View battery quote request details, manufacturer matches, and responses.",
  robots: { index: false, follow: false },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), "Quote Details");
}

/**
 * One URL, two surfaces (EBATT-666 spec §4.7): a generic `q_` id is a quote for its buyer, and
 * any other id stays the EBATT-664 legacy RFQ detail page.
 */
export default async function QuoteDetailPage(
  { params }: { params: Promise<{ id: string }> },
): Promise<React.ReactElement> {
  const { id } = await params;
  return id.startsWith("q_") ? <BuyerQuoteView quoteId={id} /> : <QuoteDetailClient />;
}
