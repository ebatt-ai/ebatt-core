import type { Metadata } from "next";
import Link from "next/link";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { BuildPipeline } from "./BuildPipeline";
import { OrchestratorDashboard } from "./OrchestratorDashboard";
import { SuitsYou } from "./SuitsYou";
import { PUBLIC_REPOSITORY_LABEL, PUBLIC_REPOSITORY_URL } from "@/lib/marketing/public-repository";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /open-source (EBATT-574; rewritten for issue #3381 at the owner's request of 12 December 2026).
 *
 * The copy is the owner's and changes only with their say-so. scripts/lib/open-source-page-copy.ts
 * holds the same strings a second time, and both the unit test and the runtime probe compare the
 * page with it, so a change here must be made there too. The repository's address is
 * in src/lib/marketing/public-repository.ts.
 * Server components throughout, no "use client".
 */

const TITLE = "Open source";
const DESCRIPTION =
  "eBatt's engineering core is open source under the GNU Affero General Public License. What the licence asks, what is left out, and how eBatt is built.";
const PAGE_URL = "https://ebatt.ai/open-source";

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
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/open-source" })) };
}

const COLUMNS = ["", "Hosted at ebatt.ai", "Self-host the open core", "Commercial licence"];

const ROWS = [
  ["Price", "Free tier, then a charge for each report", "Free", "US$33,000 per year for each instance"],
  ["Your changes to the code", "Not applicable: you do not run the code", "Must be published if you serve other people", "Stay yours"],
  [<>Enterprise edition (<code>ee/</code>) features</>, "Included", "Not included", "Included"],
  ["Permission to state “Powered by eBatt” on your own site", "No", "No", "Yes"],
  ["Support", "Community", "Community", "Defined response times"],
  ["Who it suits", "Engineers doing their own work", "Firms that run their own servers", "Manufacturers, distributors and original equipment manufacturers (OEMs)"],
];

const LINKS = [
  ["/commercial-licence", "Commercial licence"],
  ["/trust", "Trust the numbers"],
  ["/pricing", "Pricing"],
] as const;

export default function OpenSourcePage() {
  return (
    <MarketingPage
      title={TITLE}
      lede={
        <>
          The engineering core of eBatt is open source under the GNU Affero General Public License (AGPL), version 3
          or later. The code is at <a href={PUBLIC_REPOSITORY_URL}>{PUBLIC_REPOSITORY_LABEL}</a>.
        </>
      }
    >
      <MarketingSection id="why-publish" heading="Why we publish the calculations">
        <MarketingProse>
          <p>
            eBatt sizes stationary batteries and works out the ventilation their rooms need. One calculator follows
            IEEE 485, the recommended practice of the Institute of Electrical and Electronics Engineers (IEEE) for
            sizing lead-acid batteries in stationary applications; the other follows EN 50272-2, the European Standard
            (EN) on safety requirements for stationary battery installations, which sets the airflow needed to dilute
            the hydrogen a battery gives off on charge.
          </p>
          <p>
            Engineers who perform and approve battery sizings and designs are largely responsible for them and
            mistakes at this critical early stage of a project can cost an engineer their job later on. Or, a reviewer
            / auditor may request detailed calculations, so we publish both calculators in full
            under <code>src/lib/calculations/server/</code>, where anyone can read the code beside the standard and
            run it without an account or a paid licence.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="licence" heading="What the licence asks of you">
        <MarketingProse>
          <p>
            eBatt Limited, a New Zealand company, holds the copyright and publishes the code. Under the AGPL you
            may run it, change it and pass it on under the same licence. Use inside your own firm creates no duty to
            publish: an engineering firm that modifies the sizing calculator for its own projects need not publish its
            changes.
          </p>
          <p>
            Section 13 covers the other case. If you change the code and let other people use your version over a
            network, you must offer those users the source of your version, which is the position of a manufacturer
            that puts a modified eBatt behind its dealer portal and of a distributor that runs a branded copy for its
            customers. The <Link href="/commercial-licence">commercial licence</Link> lifts the obligation for an
            annual fee.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="compare" heading="Compare three ways to use eBatt">
        <MarketingProse>
          <p>
            For the middle column, start with the README in <a href={PUBLIC_REPOSITORY_URL}>the repository</a>.
          </p>
        </MarketingProse>
        <MarketingTable caption="Three ways to use eBatt, compared" columns={COLUMNS} rows={ROWS} stackBelow720 />
      </MarketingSection>
      <MarketingSection id="left-out" heading="What the public repository leaves out">
        <MarketingProse>
          <p>
            Our private repository holds some things that the public one does not. The enterprise edition
            directory, <code>ee/</code>, carries no open-source licence, and today it holds one feature, quote
            acceptance. Most of the battery catalogue and discharge-curve data belongs to the manufacturers who
            published it, so we license it separately, and the <code>docs/</code> directory stays private. We also leave
            out the settings for our own servers and build pipeline, along with the tests that read any of those files;
            the README lists the tests. Without them the core still builds and the two calculators run with no keys; the artificial intelligence (AI)
            assistant, payments, email and the customer relationship management (CRM) link each need a key from your
            own account with the provider.
          </p>
        </MarketingProse>
      </MarketingSection>
      <BuildPipeline />
      <OrchestratorDashboard />
      <SuitsYou />
      <MarketingSection id="read-next" heading="Read next">
        <MarketingProse>
          <ul>
            {LINKS.map(([href, label]) => (
              <li key={href}>
                <Link href={href}>{label}</Link>
              </li>
            ))}
          </ul>
        </MarketingProse>
      </MarketingSection>
    </MarketingPage>
  );
}
