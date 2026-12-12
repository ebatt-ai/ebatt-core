import type { Metadata } from "next";
import QuoteDashboardClient from "@/components/quotes/QuoteDashboardClient";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "My Quotes — Quote Requests | eBatt.ai",
  description:
    "View and manage your battery quote requests. Track RFQ status, manufacturer responses, and procurement progress.",
  robots: { index: false, follow: false },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), "My Quotes — Quote Requests");
}

export default function QuotesPage(): React.ReactElement {
  return <QuoteDashboardClient />;
}
