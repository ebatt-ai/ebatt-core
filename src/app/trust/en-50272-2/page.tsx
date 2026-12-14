import type { Metadata } from "next";
import type { ReactElement } from "react";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  CASES_INTRO,
  CASES_NOTE,
  CASE_COLUMNS,
  CASE_TABLE_CAPTION,
  CLAUSE_MAP,
  CLAUSE_MAP_CAPTION,
  CLAUSE_MAP_COLUMNS,
  CLAUSE_MAP_INTRO,
  DISCLOSURES,
  HEADING_CASES,
  HEADING_CLAUSE_MAP,
  HEADING_DISCLOSURES,
  HEADING_NOT_MODELLED,
  NOT_MODELLED,
  NOT_MODELLED_NOTE,
  PAGE_LEDE,
  PAGE_TITLE,
  SCOPE_PARAGRAPH,
  WORKED_CASES,
} from "./content";

/**
 * /trust/en-50272-2 (EBATT-823). The public record behind the hydrogen venting calculator: which
 * clause each printed figure rests on, which figures are eBatt's own method, and what the calculator
 * does not model. Published low-profile like /trust/first-claim: noindex, follow, absent from the
 * sitemap, the nav, the footer and /trust.
 *
 * Server component, no "use client": the page ships as HTML with no data fetch and no engine import.
 */
export async function generateMetadata(): Promise<Metadata> {
  return {
    ...(await pageMetadata({ path: "/trust/en-50272-2", index: false, follow: true })),
    title: PAGE_TITLE,
  };
}

const clauseRows = CLAUSE_MAP.map((row) => [row.element, row.clause, row.status]);
const caseRows = WORKED_CASES.map((c) => [
  c.id,
  c.battery,
  c.charge,
  c.cells,
  c.capacity,
  c.gasCurrent,
  c.q,
  c.aperture,
  c.distance,
  c.beforeFix,
  c.production,
]);

function ClauseMapSection(): ReactElement {
  return (
    <MarketingSection id="the-clause-map" heading={HEADING_CLAUSE_MAP}>
      <MarketingProse>
        <p>{SCOPE_PARAGRAPH}</p>
        <p>{CLAUSE_MAP_INTRO}</p>
        <MarketingTable
          caption={CLAUSE_MAP_CAPTION}
          columns={CLAUSE_MAP_COLUMNS}
          rows={clauseRows}
        />
      </MarketingProse>
    </MarketingSection>
  );
}

function CasesSection(): ReactElement {
  return (
    <MarketingSection id="the-ten-worked-cases" heading={HEADING_CASES}>
      <MarketingProse>
        <p>{CASES_INTRO}</p>
        <MarketingTable caption={CASE_TABLE_CAPTION} columns={CASE_COLUMNS} rows={caseRows} />
        <p>{CASES_NOTE}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

function DisclosuresSection(): ReactElement {
  return (
    <MarketingSection id="what-is-not-the-standards" heading={HEADING_DISCLOSURES}>
      <MarketingProse>
        <dl>
          {DISCLOSURES.map(({ label, text }) => (
            <div key={label}>
              <dt><strong>{label}</strong></dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </MarketingProse>
    </MarketingSection>
  );
}

function NotModelledSection(): ReactElement {
  return (
    <MarketingSection id="what-the-calculator-does-not-model" heading={HEADING_NOT_MODELLED}>
      <MarketingProse>
        <ul>
          {NOT_MODELLED.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>{NOT_MODELLED_NOTE}</p>
      </MarketingProse>
    </MarketingSection>
  );
}

export default function En50272Page(): ReactElement {
  return (
    <MarketingPage title={PAGE_TITLE} lede={PAGE_LEDE}>
      <ClauseMapSection />
      <CasesSection />
      <DisclosuresSection />
      <NotModelledSection />
    </MarketingPage>
  );
}
