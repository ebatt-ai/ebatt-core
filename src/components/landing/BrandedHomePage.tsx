/**
 * BS_S2 (EBATT-895): the home page of a site whose `brandedHome` setting is on. Every name on it
 * comes from the tenant row (R5). It carries no eBatt wordmark, no superlative claim, no
 * JSON-LD, no eBatt background image and no speed sentence (R4). Server component: no hook, no
 * request read; src/app/page.tsx passes the resolved brand and settings.
 */
import type { ReactElement } from "react";
import Link from "next/link";
import type { HomeToolSlug, SiteSettings } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";
import {
  BRANDED_HOME_CARD_ACTION,
  BRANDED_HOME_DEFAULT_LEDE,
  BRANDED_HOME_TOOLS,
  siteVendorSentence,
} from "./branded-home-tools";

interface Props {
  brand: TenantBrand;
  settings: SiteSettings;
}

export default function BrandedHomePage({ brand, settings }: Props): ReactElement {
  // parseSiteSettings only sets brandedHome for a tenant with a product name; displayName is the guard.
  const heading = brand.productName ?? brand.displayName;
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-12 text-center">
        {brand.logoUrl && <img src={brand.logoUrl} alt="" className="h-16 w-auto mx-auto mb-6" />}
        <h1 className="text-3xl md:text-5xl font-bold text-white mb-4">{heading}</h1>
        <p className="text-lg text-slate-300 max-w-2xl mx-auto">
          {settings.homeTagline ?? BRANDED_HOME_DEFAULT_LEDE}
        </p>
        {settings.siteVendorOnly && (
          <p data-site-vendor-sentence="" className="text-base text-slate-400 mt-4">
            {siteVendorSentence(brand.displayName)}
          </p>
        )}
      </section>
      <section aria-label="Tools" className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 grid gap-6 md:grid-cols-3">
        {settings.homeTools.map((slug) => <ToolCard key={slug} slug={slug} />)}
      </section>
    </div>
  );
}

function ToolCard({ slug }: { slug: HomeToolSlug }): ReactElement {
  const tool = BRANDED_HOME_TOOLS[slug];
  return (
    <article data-home-tool={slug} className="rounded-lg border border-slate-700 bg-slate-900 p-6 flex flex-col">
      <h2 className="text-xl font-semibold text-white mb-2">{tool.title}</h2>
      <p className="text-slate-400 text-sm flex-1">{tool.text}</p>
      <Link
        href={tool.href}
        aria-label={`${BRANDED_HOME_CARD_ACTION} ${tool.title}`}
        className="mt-4 inline-block text-blue-400 hover:text-blue-300 font-medium"
      >
        {BRANDED_HOME_CARD_ACTION}
      </Link>
    </article>
  );
}
