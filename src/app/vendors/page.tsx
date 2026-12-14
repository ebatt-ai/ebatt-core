import type { Metadata } from "next";
import Link from "next/link";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";
import { VENDOR_TIER_PRICE_LABEL, vendorCostSentence } from "@/lib/marketing/vendor-offer";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /vendors (EBATT-881, CM_S1). Every visible string is the owner's copy of 4 December 2026
 * (docs/prds/EBATT-COMMERCIAL-RULINGS-PRD-2026-12-04.md §5.4), word for word. The page states
 * today's facts only: no sentence about a subscription, a commission rate or any future charge.
 * EBATT-884 adds the statement paragraph only while `VENDOR_STATEMENTS_ENABLED` is exactly "true"
 * (rules R6/R8: no vendor-visible statement claim while the statement surface answers 404). The
 * page is `force-dynamic` so that owner-managed switch is read per request. The cost sentence is
 * read from `@/lib/marketing/vendor-offer`, the same function /pricing renders, so the two cannot
 * differ. Server component, no client boundary.
 */

export const dynamic = "force-dynamic";

const TITLE = "For battery vendors and manufacturers";
const WHAT_YOU_GET =
  "A listing in the catalogue engineers search, requests for quotation from engineers who have already sized the system, and the means to answer them.";
const NO_COMMISSION =
  "eBatt.ai introduces buyers to vendors. We are not a party to any contract between them and we do not take a commission on it.";
const STATEMENT_PARAGRAPH =
  "Each month we show you which of your quotes buyers accepted. eBatt charges no fee on them.";
const PAGE_URL = "https://ebatt.ai/vendors";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: WHAT_YOU_GET,
  openGraph: { title: TITLE, description: WHAT_YOU_GET, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/vendors" })) };
}

export default function VendorsPage() {
  const statementsEnabled = isVendorStatementsEnabled();
  return (
    <MarketingPage title={TITLE}>
      <MarketingSection id="what-you-get" heading="What you get">
        <MarketingProse>
          <p>{WHAT_YOU_GET}</p>
          {statementsEnabled ? <p>{STATEMENT_PARAGRAPH}</p> : null}
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="what-it-costs" heading="What it costs">
        <MarketingProse>
          <p>
            <strong>{VENDOR_TIER_PRICE_LABEL}</strong>
          </p>
          <p>{vendorCostSentence()}</p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="what-we-do-not-do" heading="What we do not do">
        <MarketingProse>
          <p>{NO_COMMISSION}</p>
          <p>
            <Link href="/terms">Terms of Service</Link>
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="how-to-start" heading="How to start">
        <MarketingProse>
          <ul>
            <li>
              <Link href="/manufacturer/register">Register as a manufacturer</Link>
            </li>
            <li>
              <Link href="/manufacturer/login">Manufacturer login</Link>
            </li>
            <li>
              <Link href="/pricing">Pricing</Link>
            </li>
          </ul>
        </MarketingProse>
      </MarketingSection>
    </MarketingPage>
  );
}
