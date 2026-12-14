import type { Metadata } from "next";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { LicenceEnquiryForm } from "@/components/commercial-licence/LicenceEnquiryForm";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /commercial-licence (SITE-02, EBATT-579). Every visible string is section 4 of the programme's
 * APPENDIX-CORRECTIONS-2026-10-03.md byte for byte; it replaces plan appendix §4 in full. The <h1>
 * is that section's Title. The "How to enquire" bullets are replaced by the enquiry form, as the
 * corrections file directs. Copy changes go through the plan, and
 * src/__tests__/app/commercial-licence-page.test.tsx pins every string. Server component; the form
 * is the only client island. The `ee/` wording and the hosted third cell are now the owner's copy
 * from docs/prds/EBATT-COMMERCIAL-RULINGS-PRD-2026-12-04.md §5.2 (EBATT-881); the older appendix
 * reference above stays as history. The price, support grant and the `not-included` and `lapse`
 * sections are the owner's copy of 5 December 2026 from the `licence-terms-2026-12` programme PRD
 * (OD-47 and OD-49); the older appendix reference above stays as history.
 *
 * The JSX is split into four section components only to keep each function short; fragments add
 * no markup, so the served HTML is the single-function version's.
 */

const TITLE = "Commercial licence";
const DESCRIPTION =
  "Who needs a commercial licence for eBatt, what it grants, what it costs, and how to ask.";
const PAGE_URL = "https://ebatt.ai/commercial-licence";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/commercial-licence" })) };
}

const WHO_NEEDS = [
  ["1", "Run a branded eBatt instance for your customers, distributors or dealers, with changes you do not want to publish",
    "AGPL §13 requires you to offer your modified source to those users"],
  ["2", "Embed the eBatt engines inside a product you sell under your own name",
    "Distribution under the AGPL carries the source obligation to your buyers"],
  ["3", "Build a closed configurator for your own market — your catalogue, your workflow, your brand",
    "Your configuration and code changes would otherwise become public"],
  ["4", <>Use the proprietary <code>ee/</code> layer: quote acceptance today, and commission routing (planned)</>,
    <><code>ee/</code> is never published under the AGPL and has no open-source licence at all</>],
  ["5", "Use the eBatt name or mark on a product or portal", "The mark is not covered by any open-source licence"],
  ["6", "Need a supported release, a response time and a named contact", "The open project offers neither"],
];

// licence-terms-2026-12 §3.2, owner copy of 5 December 2026 (OD-47, OD-49).
const SUPPORT_GRANT =
  "Six days of our time in your first two weeks, then a named contact and a stated reply time, with every release and security fix through the term";
const SELF_HOST_PRICE = "US$33,000 per year for each instance";

const GRANTS = [
  ["Closed modifications",
    "Run and modify the eBatt core without the AGPL §13 obligation to publish your changes, for the instances named in your licence"],
  [<>The <code>ee/</code> layer</>,
    "Licence to the proprietary features: quote acceptance today, and commission routing (planned)"],
  ["Trademark",
    'Permission to state "Powered by eBatt" on your instance, under the trademark policy published with the repository'],
  ["Support", SUPPORT_GRANT],
  ["Release stream", "A supported release you can pin to, rather than the public main branch"],
  ["Assurance",
    "The open core remains published under the AGPL regardless of what happens to your licence, so nothing you build on can be withdrawn from you"],
  ["Continuity of the licensor",
    <>Your licence is with eBatt Limited <strong>and its successors and assigns</strong>, so it survives any reorganisation of ours without you renegotiating it</>],
];

const PRICES = [
  [<strong>Self-host commercial licence</strong>, <strong>{SELF_HOST_PRICE}</strong>,
    <>One instance you host, closed modifications, <code>ee/</code> layer, support, trademark permission</>],
  [<strong>Hosted white-label</strong>, <strong>By quote</strong>,
    "One branded site we host and operate for you, your catalogue and branding, support. One flat annual fee for each branded site"],
  [<strong>OEM or field-of-use licence</strong>, <strong>By quote</strong>,
    "Embedding in a product you sell; exclusivity in a defined field; multiple instances; custom development"],
];

const PRICE_TERMS =
  "The self-host price is for each instance. An instance is one production copy and one test copy, run for one company, one brand and one country; a second brand or a second country is a second instance at the same price. The price does not move with the number of users, quotes or calculations, and it is fixed for the first three years of your licence. Embedding eBatt in a product you sell, several instances under one agreement and exclusivity in a field are the OEM licence, which we quote.";
const NOT_INCLUDED = [
  ["Hosting and operating your instance", "You run it. If you would rather we did, that is the hosted white-label"],
  ["Installation and set-up beyond your first two weeks", "Six days of our time in your first two weeks are included. After that, our time is quoted by the day before work starts"],
  ["Custom development", "A fixed-scope project with acceptance gates, quoted separately"],
  ["Battery catalogue and discharge-curve data", "Licensed separately, under the manufacturers' terms"],
  ["Further instances, embedding or exclusivity", "The OEM or field-of-use licence, by quote"],
  ["Battery engineering and reviewed designs", "Not part of a software licence. The engineer who signs a design owns it"],
];

/** Sections "why" and "who-needs". */
function WhyAndWhoSections(): React.JSX.Element {
  return (
    <>
      <MarketingSection id="why" heading="Why this document exists">
        <MarketingProse>
          <p>
            eBatt&apos;s engineering core is published under an open-source licence, the GNU Affero
            General Public Licence version 3.0, so that any engineer can read the IEEE 485
            implementation, check it against the standard, and disagree with it in public. That is
            the point: a battery sizing whose method you cannot inspect is a number you have to take
            on trust, and consulting engineers are not paid to take numbers on trust. The AGPL makes
            one demand in return, and it is the demand that brings most companies to this page: if
            you run a modified copy of the software as a service to anyone over a network, you must
            offer those users your modified source. For an engineering firm doing its own project
            work that obligation never bites; for a manufacturer embedding eBatt in a product, or a
            distributor running a branded portal for its dealers, it bites hard.
          </p>
          <p>
            The commercial licence removes it. You pay an annual fee; your modifications stay yours;
            the core stays open for everyone else.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="who-needs" heading="Who needs a commercial licence">
        <MarketingProse>
          <p>You need one if any of these describes what you intend to do.</p>
        </MarketingProse>
        <MarketingTable caption="Who needs a commercial licence"
          columns={["", "Situation", "Why the AGPL is a problem"]} rows={WHO_NEEDS} />
        <MarketingProse>
          <p>
            You do <strong>not</strong> need one to use ebatt.ai as a customer, to self-host the open
            core for your own internal engineering work, to modify it for that work, or to contribute
            improvements back to the project; the AGPL already gives you every one of those, free,
            and we would rather you took it than paid for something you do not need.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}

/** Sections "grants" and "not-granted". */
function GrantSections(): React.JSX.Element {
  return (
    <>
      <MarketingSection id="grants" heading="What the licence grants">
        <MarketingTable caption="What the licence grants" columns={["", "Grant"]} rows={GRANTS} />
        <MarketingProse>
          <p>
            We licence battery catalogue and discharge-curve data separately. The software licence
            does not cover it, because most of it is not ours to sublicense; it comes from
            manufacturers under their own terms.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="not-granted" heading="What the licence does not grant">
        <MarketingProse>
          <p>
            Exclusivity is not on this page, and it is not on this price list. Exclusivity in a
            defined field of use — DC power-system configurators for a named market, say — is a
            separate negotiation with its own fee, its own term and its own boundaries, because
            granting it costs us every other customer in that field. Ask, and we will quote it.
          </p>
          <p>
            Nor does the licence make eBatt liable for your engineering. The IEEE 485 compliance
            certificate carries the calculation engine version that produced it, and the
            adjudication record states which reading of the standard each figure follows, so a
            reviewer who doubts a number can trace it back to the clause and to the decision taken
            about that clause. The engineer who signs the design still owns it.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}

/** The price's exclusions and the consequence of lapse (licence-terms-2026-12 §3.2, OD-47/OD-49). */
function ExclusionsAndLapseSections(): React.JSX.Element {
  return (
    <>
      <MarketingSection id="not-included" heading="What the price does not include">
        <MarketingTable
          caption="What the price does not include"
          columns={["Not included", "How you get it"]}
          rows={NOT_INCLUDED}
        />
      </MarketingSection>
      <MarketingSection id="lapse" heading="If you stop paying">
        <MarketingProse>
          <p>
            Three things follow. You keep the code we developed for you and you paid for. Your right
            to run the <code>ee/</code> layer, and to keep your changes to the core private, ends
            with the licence. The open core stays free under the AGPL, so you can go on running it
            on the AGPL&apos;s terms, which means publishing the changes you serve to others.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}

/** Sections "price-list", "not-included", "lapse" and "enquire"; the form sits between the two enquiry sentences. */
function PriceAndEnquireSections(): React.JSX.Element {
  return (
    <>
      <MarketingSection id="price-list" heading="Price list">
        <MarketingTable caption="Price list" columns={["Licence", "Price", "What it covers"]} rows={PRICES} />
        <MarketingProse>
          <p>{PRICE_TERMS}</p>
          <p>
            We quote development work separately, as a fixed-scope project with acceptance gates:
            building your configurator, importing your catalogue, integrating your quoting workflow.
            You pay for a phase when it meets the specification, not before.
          </p>
        </MarketingProse>
      </MarketingSection>
      <ExclusionsAndLapseSections />
      <MarketingSection id="enquire" heading="How to enquire">
        <MarketingProse>
          <p>Tell us, in a paragraph, what you want to run and who will use it. That is enough to price it.</p>
        </MarketingProse>
        <LicenceEnquiryForm />
        <MarketingProse>
          <p>
            You will get a written answer with a price, a term and the boundaries of the grant. No
            call is required to get a number.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}

export default function CommercialLicencePage(): React.JSX.Element {
  return (
    <MarketingPage title={TITLE}>
      <WhyAndWhoSections />
      <GrantSections />
      <PriceAndEnquireSections />
      <p className="text-sm text-[color:var(--foreground-muted)]">
        eBatt™ is a trademark of eBatt Limited. It is not yet registered.
      </p>
    </MarketingPage>
  );
}
