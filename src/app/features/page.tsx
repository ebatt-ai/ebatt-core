import type { ReactElement, ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingTable } from "@/components/marketing/MarketingProse";
import { FeatureActions } from "./FeatureActions";
import { FeatureStateTag, StateLegend } from "./states";
import { resolveFeaturesTenant } from "./layout";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { FEATURE_ENTRIES, FEATURE_SECTIONS, ISSUE_LOG_TAB_ENABLED } from "@/lib/marketing/features";
import { FEATURE_STATE_FILTERS, matchesStateFilter, resolveFeature, type FeatureStateFilter } from "@/lib/marketing/features/resolve";
import { type FeatureState, type FeatureSwitchValues, type ResolvedFeature } from "@/lib/marketing/features/types";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";
import { getDesignReviewOffer } from "@/lib/design-review/offer";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

// The page declares its canonical; title and description stay on ./layout.tsx.
export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ path: "/features" });
}

const LINK = "text-[color:var(--accent-light)] underline underline-offset-2";
const CLOSING_LINKS = [
  ["/trust", "Trust the numbers"], ["/pricing", "Pricing"],
  ["/open-source", "Open source"], ["/commercial-licence", "Commercial licence"],
] as const;
const CHECKED_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const OLDEST_CHECKED_ON = FEATURE_ENTRIES.reduce(
  (oldest, entry) => (entry.checkedOn < oldest ? entry.checkedOn : oldest),
  FEATURE_ENTRIES[0].checkedOn,
);

function readSwitches(): FeatureSwitchValues {
  return {
    engineeringCharge: DEFAULT_SITE_SETTINGS.engineeringCharge,
    letterOfIntent: isLetterOfIntentEnabled(),
    vendorStatements: isVendorStatementsEnabled(),
    reviewedDesign: getDesignReviewOffer().onSale,
  };
}

function filterOf(raw: string | string[] | undefined): FeatureStateFilter {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return FEATURE_STATE_FILTERS.find((option) => option.value === value)?.value ?? "all";
}

function limitLabel(state: FeatureState): string {
  return state === "off" ? "Why it is off:" : state === "not-built" ? "Today:" : "Limit:";
}

function row(feature: ResolvedFeature): ReactNode[] {
  const { entry, state, limit } = feature;
  return [
    <span key="name">
      <span className="mb-1 block font-semibold text-foreground">{entry.name}</span>
      <FeatureStateTag state={state} />
    </span>,
    <span key="body">
      <p className="mb-1">{entry.what}</p>
      <p className="m-0"><span className="font-semibold text-foreground">{limitLabel(state)} </span>{limit}</p>
    </span>,
    <FeatureActions key="action" feature={feature} />,
  ];
}

export default async function FeaturesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactElement> {
  const tenant = await resolveFeaturesTenant();
  if (tenant.id !== DEFAULT_TENANT_ID) notFound();

  const filter = filterOf((await props.searchParams).state);
  const values = readSwitches();
  const sections = FEATURE_SECTIONS.map((section) => ({
    id: section.id,
    heading: section.heading,
    note: section.note,
    rows: section.entries
      .map((entry) => resolveFeature(entry, values))
      .filter((feature) => matchesStateFilter(feature.state, filter))
      .map(row),
  })).filter((section) => section.rows.length > 0);
  const checked = CHECKED_FORMAT.format(new Date(`${OLDEST_CHECKED_ON}T00:00:00Z`));

  return (
    <>
      <p className="mb-6 text-sm text-[color:var(--foreground-muted)]">Checked against the code on {checked}.</p>
      <StateLegend />
      <div className="mb-10 flex flex-wrap items-baseline gap-x-6 gap-y-2 text-sm">
        <span className="font-semibold text-foreground">State</span>
        {FEATURE_STATE_FILTERS.map((option) => (
          <Link key={option.value} href={option.value === "all" ? "/features" : `/features?state=${option.value}`}
            className={LINK} aria-current={filter === option.value ? "page" : undefined}>
            {option.label}
          </Link>
        ))}
        <span className="ml-3 font-semibold text-foreground">Area</span>
        {sections.map((section) => (
          <Link key={section.id} href={`#${section.id}`} className={LINK}>{section.heading}</Link>
        ))}
      </div>
      {sections.length === 0 ? (
        <p className="text-[color:var(--foreground-muted)]">Nothing in this state.</p>
      ) : (
        sections.map((section) => (
          <MarketingSection key={section.id} id={section.id} heading={section.heading}>
            {section.note ? (
              <p className="mb-4 max-w-[68ch] text-[color:var(--foreground-muted)]">{section.note}</p>
            ) : null}
            <MarketingTable caption={section.heading} rows={section.rows} stackBelow720 />
          </MarketingSection>
        ))
      )}
      <ul className="mt-12 flex list-none flex-wrap gap-x-6 gap-y-2 border-t border-[color:var(--border)] p-0 pt-5">
        {CLOSING_LINKS.map(([href, label]) => (
          <li key={href}><Link href={href} className={LINK}>{label}</Link></li>
        ))}
        {ISSUE_LOG_TAB_ENABLED ? <li><Link href="/features/issues" className={LINK}>Issue log</Link></li> : null}
      </ul>
    </>
  );
}
