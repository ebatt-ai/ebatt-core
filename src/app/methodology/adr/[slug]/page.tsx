import type { Metadata } from "next";
import type { ReactElement } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingPage } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";
import { ADR_BODIES, type AdrBody } from "@/lib/marketing/generated-adr-content";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /methodology/adr/[slug] (SITE-04, EBATT-578). One record, as published, keyed by its filename
 * stem (never its number: two records are ADR-012). The HTML was sanitised at generation time
 * (scripts/lib/adr-render.ts); HTML comments in the source were removed there and are never
 * rendered (APPENDIX-CORRECTIONS-2026-10-03 §6b), and COMMENTS_NOTE says so on every record. No
 * generateStaticParams, no fs, no runtime markdown: anything outside ADR_BODIES is notFound().
 * Server component. No link to the record's source file: the records are also published in
 * github.com/ebatt-ai/ebatt-core (REL-05, 13 December 2026), but a per-record link is not built.
 */
const DESCRIPTION = "Every contested reading of a standard in eBatt, with its reasoning, published in full.";
/** Corrections §6b item 2, as corrected 3 October 2026. Short-form; ships byte for byte. */
const COMMENTS_NOTE = "Working comments in the source record are not rendered here.";
/** What MarketingProse does not style in a rendered record (spec D9). */
const BODY = [
  "[&_h2]:mb-4 [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:text-foreground",
  "[&_h4]:mb-2 [&_h4]:mt-6 [&_h4]:font-semibold [&_h4]:text-foreground",
  "[&_pre]:mb-4 [&_pre]:overflow-x-auto [&_code]:text-foreground [&_table]:block [&_table]:overflow-x-auto",
].join(" ");

type Props = { params: Promise<{ slug: string }> };

function bodyFor(slug: string): AdrBody | undefined {
  return Object.prototype.hasOwnProperty.call(ADR_BODIES, slug) ? ADR_BODIES[slug] : undefined;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const body = bodyFor(slug);
  if (!body) return {};
  const url = `https://ebatt.ai/methodology/adr/${slug}`;
  return {
    ...(await pageMetadata({ path: `/methodology/adr/${slug}`, title: body.heading, description: DESCRIPTION })),
    openGraph: { title: body.heading, description: DESCRIPTION, url, siteName: "eBatt.ai", type: "article" },
  };
}

export default async function AdrRecordPage({ params }: Props): Promise<ReactElement> {
  const { slug } = await params;
  const body = bodyFor(slug);
  if (!body) notFound();
  return (
    <MarketingPage title={body.heading}>
      <MarketingProse>
        <div data-adr-body={slug} className={BODY} dangerouslySetInnerHTML={{ __html: body.html }} />
        <p data-adr-comments-note="">{COMMENTS_NOTE}</p>
        <p>
          <Link href="/methodology/adr">Adjudication records</Link>
        </p>
      </MarketingProse>
    </MarketingPage>
  );
}
