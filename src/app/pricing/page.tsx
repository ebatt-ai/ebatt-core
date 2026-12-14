import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { CREDIT_COSTS, CREDIT_PACKS } from "@/lib/credits/types";
import { PRICING_PROMISES } from "@/lib/marketing/pricing-promises";
import { VENDOR_TIER_PRICE_LABEL, vendorCostSentence } from "@/lib/marketing/vendor-offer";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /pricing (SITE-05, EBATT-576). Every visible string is section 7 of the programme's
 * APPENDIX-CORRECTIONS-2026-10-03.md, which replaces plan appendix §7. Every credit price and
 * credit cost is read from CREDIT_COSTS and CREDIT_PACKS, the constants the credit-pack checkout
 * charges and the credit manager deducts; only the free tiers and the licence prices (owner
 * decision 8) are literals. The seeding-window figures (OD-14) come from `schema/config.json` via
 * `@/lib/credits/seeding-window`; the sentence states both conditions, so it is true before and
 * after the window without a dynamic render (A1). The three promises and the vendors sentence are
 * the owner's copy of 4 December 2026 (EBATT-881,
 * docs/prds/EBATT-COMMERCIAL-RULINGS-PRD-2026-12-04.md §5.1), read from `@/lib/marketing`. Import
 * nothing from `@/lib/stripe`: its index re-exports the Stripe SDK client. Never render a pack's
 * description field. src/__tests__/app/pricing-page.test.tsx pins every string. Server component,
 * no client boundary.
 */

const TITLE = "Pricing";
const DESCRIPTION =
  "What eBatt costs — reports, credits, expert requests, hosted white-label and the self-host commercial licence.";
const PAGE_URL = "https://ebatt.ai/pricing";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/pricing" })) };
}

/** A credit count as the table words it; a cost of nothing reads "Free". */
function credits(count: number): string {
  return count === 0 ? "Free" : `${count} credit${count === 1 ? "" : "s"}`;
}

/** Cents as US dollars. Whole amounts print whole unless `showCents` is set, as the copy does. */
function usd(cents: number, showCents = false): string {
  const digits = showCents || cents % 100 !== 0 ? 2 : 0;
  const amount = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `US$${amount}`;
}

const bold = (text: string) => <strong>{text}</strong>;

const PACKS = Object.values(CREDIT_PACKS);
const PER_REPORT = PACKS.map((pack) => pack.per_report_cost);

const PACK_PRICES = PACKS.map((pack, i) => (
  <span key={pack.stripe_price_id}>
    {i > 0 ? ", " : null}
    <strong>{usd(pack.price_cents)}</strong> for {pack.credits}
  </span>
));

const SELF_HOST_COVERS = (
  <>
    One instance you host, closed modifications, <code>ee/</code> layer, support
  </>
);

const COLUMNS = ["Tier", "Price", "What it covers"];

const ROWS: ReadonlyArray<readonly ReactNode[]> = [
  ["Calculators", bold("Free"), "IEEE 485 sizing, hydrogen venting, DC system configuration, on screen"],
  [
    "Draft report",
    bold(credits(CREDIT_COSTS.draft_pdf)),
    'The complete report, overprinted "DRAFT — NOT FOR PROFESSIONAL SUBMISSION" and footed as an evaluation copy, for checking the numbers before you commit',
  ],
  [
    "Submission report",
    bold(credits(CREDIT_COSTS.submission_pdf)),
    "The same content without the draft overprint or the evaluation-copy footer, for client submittals, tenders and compliance packages. IEEE 485 or EN 50272-2",
  ],
  [
    "Credits",
    PACK_PRICES,
    `${usd(Math.max(...PER_REPORT), true)} down to ${usd(Math.min(...PER_REPORT), true)} per submission report`,
  ],
  [
    "Document sets and packages",
    `${credits(CREDIT_COSTS.document_set)} each`,
    "A collated document-set download, a design-package upgrade, or an assembled project package",
  ],
  ["Expert request", credits(CREDIT_COSTS.expert_request), "An engineer reviews your design and replies in a thread on the project"],
  [
    <Link href="/vendors">Vendors and manufacturers</Link>,
    bold(VENDOR_TIER_PRICE_LABEL),
    vendorCostSentence(),
  ],
  [
    "Self-host the open core",
    bold("Free"),
    "The AGPL core on your own server, for any use the licence allows. You publish the changes you serve to others. The code is at github.com/ebatt-ai/ebatt-core",
  ],
  [
    "Hosted white-label",
    bold("By quote"),
    "Your brand, your catalogue, we host and operate it. One flat annual fee for each branded site",
  ],
  ["Self-host commercial licence", bold("US$33,000/yr for each instance"), SELF_HOST_COVERS],
  ["OEM or field-of-use", bold("By quote"), "Embedding, exclusivity in a defined field, custom development"],
];

const LINES = [
  "The hosted white-label fee is one flat annual fee for each branded site; a second brand or a second country is a second site at the same fee.",
  "The self-host licence is US$33,000 a year for each instance: one production copy and one test copy, for one company, one brand and one country. A second brand or a second country is a second instance at the same price, and the price does not move with users, quotes or calculations.",
  "Prices in US dollars, excluding tax.",
];

export default function PricingPage() {
  return (
    <MarketingPage title={TITLE}>
      <MarketingTable caption={TITLE} columns={COLUMNS} rows={ROWS} />
      <MarketingSection id="three-promises" heading="Three promises">
        <MarketingProse>
          <ol>
            {PRICING_PROMISES.map((promise) => (
              <li key={promise}>{promise}</li>
            ))}
          </ol>
        </MarketingProse>
      </MarketingSection>
      <MarketingProse>
        {LINES.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>
          <Link href="/commercial-licence">Commercial licence</Link>
        </p>
      </MarketingProse>
    </MarketingPage>
  );
}
