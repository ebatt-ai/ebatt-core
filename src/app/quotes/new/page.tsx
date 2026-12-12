import type { Metadata } from "next";
import NewQuoteClient from "@/components/quotes/NewQuoteClient";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "New Quote Request | eBatt.ai",
  description: "Create a new battery quote request for manufacturer matching.",
  robots: { index: false, follow: false },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), "New Quote Request");
}

export default function NewQuotePage(): React.ReactElement {
  return <NewQuoteClient />;
}
