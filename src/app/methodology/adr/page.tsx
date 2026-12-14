import type { Metadata } from "next";
import type { ReactElement, ReactNode } from "react";
import Link from "next/link";
import { MarketingPage } from "@/components/marketing/MarketingPage";
import { MarketingTable } from "@/components/marketing/MarketingProse";
import { ADR_IEEE485_METHOD_SLUGS, ADR_RECORDS, type AdrIndexRow } from "@/lib/marketing/generated-adr-content";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /methodology/adr (SITE-04, EBATT-578). Plan appendix §6 as corrected by
 * APPENDIX-CORRECTIONS-2026-10-03 §6: every record in adr/, counted at build time, never stated as
 * a figure; both ADR-012 records; detail pages routed by filename slug. Server component.
 * Appendix §6's calculator cross-link is not built here (spec D13).
 */
const TITLE = "Adjudication records";
const DESCRIPTION = "Every contested reading of a standard in eBatt, with its reasoning, published in full.";
const PAGE_URL = "https://ebatt.ai/methodology/adr";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/methodology/adr" })) };
}

const COLUMNS = ["Number", "Title", "Status", "Date"];
const METHOD = new Set(ADR_IEEE485_METHOD_SLUGS);
const LINK = "text-[color:var(--accent-light)] underline underline-offset-2";

function row(r: AdrIndexRow): ReactNode[] {
  const title = r.rendered ? <Link href={`/methodology/adr/${r.slug}`} className={LINK}>{r.title}</Link> : r.title;
  return [`ADR-${r.number}`, title, r.statusSummary, r.date ?? ""];
}

export default function AdrIndexPage(): ReactElement {
  return (
    <MarketingPage
      title={TITLE}
      lede="Where a standard admits more than one reading, this is the reading eBatt implements, and why."
    >
      <MarketingTable
        caption={TITLE}
        columns={COLUMNS}
        groups={[
          { label: "IEEE 485 method", rows: ADR_RECORDS.filter((r) => METHOD.has(r.slug)).map(row) },
          { rows: ADR_RECORDS.filter((r) => !METHOD.has(r.slug)).map(row) },
        ]}
      />
    </MarketingPage>
  );
}
