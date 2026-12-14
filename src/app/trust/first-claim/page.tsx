import type { Metadata } from "next";
import type { ReactElement } from "react";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BOUNDS_PARAGRAPH,
  CHECKED_AGAIN_DETAIL,
  CHECKED_AGAIN_PARAGRAPH,
  CLAIM_CONDITIONS,
  CLAIM_PARAGRAPH,
  CLOSEST_PARAGRAPH,
  HEADING_CHECKED_AGAIN,
  HEADING_CURRENT,
  HEADING_FOUND,
  HEADING_OWN_DATE,
  HEADING_SEARCH,
  HEADING_SOURCES,
  HEADING_STOPS,
  HEADING_WHAT_THE_CLAIM_SAYS,
  LIMITS_PARAGRAPH,
  NOT_FOUND_PARAGRAPH,
  OWN_DATE_PARAGRAPH,
  REPORT_LEDE,
  REVIEW_PARAGRAPH,
  SEARCH_PARAGRAPH,
  SECOND_CLOSEST_PARAGRAPH,
  SOURCE_BULLETS,
  TABLE_COLUMNS,
  TABLE_ROWS,
  type ReportLink,
} from "./content";

/**
 * /trust/first-claim (EBATT-802, OD-W3/OD-W4). The dated basis for the home-page claim, published
 * low-profile: noindex, follow, absent from the sitemap, the nav, the footer and /trust, and the
 * only anchors on the page are its 20 external source links.
 *
 * Server component, no "use client": the report ships as HTML. The root layout reads cookies(), so
 * Next may render this route per request rather than prerender it; the served response is the same
 * and no export const dynamic is added to force a build-mode claim (plan §1.2).
 */
const TITLE = "Basis for the home-page claim of being first";
const TABLE_CAPTION = "Products examined, with the earliest date we could evidence and the condition each fails";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...(await pageMetadata({ path: "/trust/first-claim", index: false, follow: true })),
    title: TITLE,
  };
}

const isLink = (part: string | ReportLink): part is ReportLink => typeof part !== "string";

function SourceList(): ReactElement {
  return (
    <ul>
      {SOURCE_BULLETS.map((bullet, i) => (
        <li key={i}>
          {bullet.map((part, j) =>
            isLink(part) ? (
              <a key={j} href={part.href} rel="noopener noreferrer">
                {part.text}
              </a>
            ) : (
              part
            ),
          )}
        </li>
      ))}
    </ul>
  );
}

function ClaimSays(): ReactElement {
  return (
    <MarketingSection id="what-the-claim-says" heading={HEADING_WHAT_THE_CLAIM_SAYS}>
      <MarketingProse>
        <p>{CLAIM_PARAGRAPH}</p>
        <p>{BOUNDS_PARAGRAPH}</p>
        <ol>
          {CLAIM_CONDITIONS.map(({ lead, text }) => (
            <li key={lead}><strong>{lead}</strong> {text}</li>
          ))}
        </ol>
      </MarketingProse>
    </MarketingSection>
  );
}

function OwnDate(): ReactElement {
  return (
    <MarketingSection id="ebatts-own-date" heading={HEADING_OWN_DATE}>
      <MarketingProse>
        <p>{OWN_DATE_PARAGRAPH}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function HowWeSearched(): ReactElement {
  return (
    <MarketingSection id="how-we-searched" heading={HEADING_SEARCH}>
      <MarketingProse>
        <p>{SEARCH_PARAGRAPH}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function WhatWeFound(): ReactElement {
  return (
    <MarketingSection id="what-we-found" heading={HEADING_FOUND}>
      <MarketingProse>
        <p>{NOT_FOUND_PARAGRAPH}</p>
        <MarketingTable caption={TABLE_CAPTION} columns={TABLE_COLUMNS} rows={TABLE_ROWS} />
        <p>{CLOSEST_PARAGRAPH}</p>
        <p>{SECOND_CLOSEST_PARAGRAPH}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function WhereItStops(): ReactElement {
  return (
    <MarketingSection id="where-the-search-stops" heading={HEADING_STOPS}>
      <MarketingProse>
        <p>{LIMITS_PARAGRAPH}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function KeepingItCurrent(): ReactElement {
  return (
    <MarketingSection id="keeping-it-current" heading={HEADING_CURRENT}>
      <MarketingProse>
        <p>{REVIEW_PARAGRAPH}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function SourcesSection(): ReactElement {
  return (
    <MarketingSection id="sources" heading={HEADING_SOURCES}>
      <MarketingProse>
        <SourceList />
      </MarketingProse>
    </MarketingSection>
  );
}

function CheckedAgain(): ReactElement {
  return (
    <MarketingSection id="checked-again" heading={HEADING_CHECKED_AGAIN}>
      <MarketingProse>
        <p>{CHECKED_AGAIN_PARAGRAPH}</p>
        <p>{CHECKED_AGAIN_DETAIL}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

export default function FirstClaimPage(): ReactElement {
  return (
    <MarketingPage title={TITLE} lede={REPORT_LEDE}>
      <ClaimSays />
      <OwnDate />
      <HowWeSearched />
      <WhatWeFound />
      <WhereItStops />
      <KeepingItCurrent />
      <SourcesSection />
      <CheckedAgain />
    </MarketingPage>
  );
}
