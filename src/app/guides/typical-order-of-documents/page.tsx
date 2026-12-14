import type { Metadata } from "next";
import type { ReactElement } from "react";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";
import {
  TYPICAL_ORDER_OF_DOCUMENTS,
  orderOfDocumentsLines,
} from "@/lib/legal/order-of-documents";
import { pageMetadata } from "@/lib/seo/metadata";

const TITLE = TYPICAL_ORDER_OF_DOCUMENTS.title;
const DESCRIPTION =
  "A typical order of documents for an equipment purchase: which document applies when two disagree, and the rules that go with the order.";
const LEDE =
  "A typical order. It shows which document usually applies when two of them disagree.";
const PAGE_URL = "https://ebatt.ai/guides/typical-order-of-documents";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/guides/typical-order-of-documents" })) };
}

export default function TypicalOrderOfDocumentsPage(): ReactElement {
  const lines = orderOfDocumentsLines();
  return (
    <MarketingPage title={TITLE} lede={LEDE}>
      <MarketingSection id="order" heading="The typical order">
        <MarketingProse>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.mandatoryLawNote}</p>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.conflictRule}</p>
          <ol>
            {lines.map((line) => (
              <li key={line.rank}>{line.label}</li>
            ))}
          </ol>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="rules" heading="Rules that go with the order">
        <MarketingProse>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.deviationRule}</p>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.warrantyRule}</p>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.lastRankRule}</p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="guidance" heading="What this guidance is">
        <MarketingProse>
          <p>{TYPICAL_ORDER_OF_DOCUMENTS.notLegalAdvice}</p>
        </MarketingProse>
      </MarketingSection>
    </MarketingPage>
  );
}
