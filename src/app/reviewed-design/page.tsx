import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingPage } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";
import ReviewedDesignForm from "@/components/design-review/ReviewedDesignForm";
import { getDesignReviewOffer } from "@/lib/design-review/offer";
import { DESIGN_REVIEW_TERMS } from "@/lib/design-review/terms";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ path: "/reviewed-design" });
}

/** Cents as US dollars, the whole-dollar rule /pricing uses. */
function usd(cents: number): string {
  const digits = cents % 100 !== 0 ? 2 : 0;
  const amount = (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `US$${amount}`;
}

export default function ReviewedDesignPage(): React.ReactElement {
  const offer = getDesignReviewOffer();
  const priceMinor = offer.priceMinor;
  if (!offer.onSale || priceMinor === null) notFound();
  return (
    <MarketingPage title="Reviewed design" lede="A design review, signed by eBatt's founder.">
      <MarketingProse>
        <p>The price is {usd(priceMinor)}.</p>
        <p>eBatt's founder reviews the design you send and signs the review that is returned to you.</p>
        {DESIGN_REVIEW_TERMS.sections.map((section) => (
          <section key={section.heading}>
            <h3>{section.heading}</h3>
            <p>{section.body}</p>
          </section>
        ))}
      </MarketingProse>
      <ReviewedDesignForm priceLabel={usd(priceMinor)} termsVersion={offer.termsVersion} />
    </MarketingPage>
  );
}
