import type { Metadata } from "next";
import type { ReactElement } from "react";
import Link from "next/link";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { ADR_RECORD_COUNT, DC_SYSTEM_COUNT, ENGINE_LINES_OVER } from "@/lib/marketing/generated-adr-content";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /trust (SITE-03, EBATT-578). Plan appendix §5 as corrected by APPENDIX-CORRECTIONS-2026-10-03
 * §5a and §5b, byte for byte; src/__tests__/app/trust-page.test.tsx pins it. The engine size
 * (rounded down to the thousand, #1856), the record count and the DC system count are generated
 * (scripts/generate-adr-content.ts) and must never be typed here. "The project record" is corrections §5c, byte for byte (EBATT-590):
 * two of its three properties are stated as limits on purpose, so never reword them into guarantees.
 * The DC paragraph names no data vintage (#1880, EBATT-698): the configurator shows each row's own.
 * Server component, no "use client".
 */
const TITLE = "Trust the numbers";
const DESCRIPTION =
  "How eBatt's IEEE 485 implementation is built, checked and recorded — including what it does not do.";
const PAGE_URL = "https://ebatt.ai/trust";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/trust" })) };
}

/**
 * The one figure here that cannot be derived: a CI fact, pinned to GitHub Actions run 37094348909
 * (workflow unit-tests, event pull_request, branch iwo/EBATT-BUGFIX-1289, head b7811c9c,
 * 3 October 2026; corrections §5b). Never "on main": .github/workflows/unit-tests.yml has had no
 * push:main trigger since 27 September 2026. Re-pin every field from one run's log, or none.
 */
const TEST_RUN = {
  runId: "37094348909",
  passed: 14108,
  failed: 0,
  skipped: 11,
  files: 1111,
  branch: "iwo/EBATT-BUGFIX-1289",
  date: "3 October 2026",
} as const;

const fmt = (n: number): string => n.toLocaleString("en-US");

const EVIDENCE = [
  ["Engine", <><strong>over {fmt(ENGINE_LINES_OVER)} lines</strong>, server-side only, never sent to the browser</>],
  [
    "Tests",
    <span data-ci-run={TEST_RUN.runId}>
      <strong>
        {fmt(TEST_RUN.passed)} passing, {TEST_RUN.failed} failing, {TEST_RUN.skipped} skipped, across{" "}
        {fmt(TEST_RUN.files)} files
      </strong>{" "}
      — the <code>unit-tests</code> run on branch <code>{TEST_RUN.branch}</code>, {TEST_RUN.date}
    </span>,
  ],
  ["Adjudication records", <><strong>{ADR_RECORD_COUNT}</strong>, published at <code>/methodology/adr</code></>],
  ["Stamped on the IEEE 485 compliance certificate", "Calculation engine version"],
  ["Standards implemented", "IEEE Std 485-2020 · EN 50272-2"],
];

const LINKS = [
  ["/methodology/adr", "Adjudication records"],
  ["/methodology", "Methodology"],
  ["/open-source", "Open source"],
] as const;

export default function TrustPage(): ReactElement {
  return (
    <MarketingPage
      title="Why you can check this"
      lede="Every figure traces to a clause, and every contested reading is written down."
    >
      <MarketingSection id="method" heading="The method">
        <MarketingProse>
          <p>
            IEEE Std 485-2020 is not a formula; it is a procedure with judgement in it. Sizing a battery to it
            means choosing a reading of §6 — which section of the duty cycle governs, which capacity rating
            factor applies at which duration, what to do when a duty falls outside the manufacturer&apos;s
            measured range — and a calculator that hides those choices is not simpler, only quieter.
          </p>
          <p>
            eBatt makes each one explicit. Nothing is hidden. The duty-cycle worksheet prints every period, its
            current change, its time to the end of the governing section, its capacity rating factor and its
            section term, and it marks the section the battery was sized on. The compliance notes name the
            clause behind each step. Where the standard is genuinely ambiguous, we record the reading as an
            architecture decision record, with its reasoning, and publish it.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="adjudication-record" heading="The adjudication record">
        <MarketingProse>
          <p>
            Six of those records settle the IEEE 485 questions specifically, ADR-015 to ADR-020: the
            section-walk method, the capacity rating factor and its long-end clamp, the temperature and voltage
            window, out-of-range depth of discharge, and end-of-discharge and equalise voltages. A seventh,
            ADR-028, came later — written on 21 September 2026 after a walkthrough found the symbol Kt attached
            to two different quantities on one screen. It rules which of them may carry the symbol, records the
            three alternatives it rejected and the reason for each, and names the mismatch the fix left behind
            rather than tidying it out of sight.
          </p>
          <p>
            That last clause is the point of the whole page. An adjudication record listing only the decisions
            that went well would be marketing.
          </p>
        </MarketingProse>
        <MarketingTable caption="Evidence table" rows={EVIDENCE} />
      </MarketingSection>
      <MarketingSection id="project-record" heading="The project record">
        <MarketingProse>
          <p>
            A requirement confirmed through the requirements path carries its own provenance: the field, the
            value, where the value came from and the moment it landed. Write the same field later through
            another path and the entry is dropped, rather than kept as a stale claim. That field then carries no
            provenance at all, and we would rather leave the gap than keep the lie. Provenance also covers only
            the requirement inputs an engineer confirms, not the figures a calculation derives from them, so the
            honest summary is narrower than it first sounds: you can establish where an input came from, and you
            trace a computed number through its clause and its adjudication record instead.
          </p>
          <p>
            Stage status works the same way round. The application derives each stage&apos;s status on every
            read from evidence it can point at — a requirements record, a specification document, an IEEE 485
            result, a selected battery, a saved layout with its drawings, a request for quotation that somebody
            actually sent, and a package that reached completion rather than one somebody remembered ticking off
            on a Friday afternoon — and it never consults the stored status map that earlier versions kept. But
            the evidence test asks whether a result is present, not whether it is a result. An owner patching
            their own project can put an empty object where a calculation belongs. The stage counts it. So a
            project can be made to look further along than its artefacts justify, and that is a limit of an
            owner-scoped API rather than a claim anyone should read as a guarantee.
          </p>
          <p>
            The third one is the sentence engineers actually ask for, and it holds without qualification. If the
            assistant proposes a value that differs from one the engineer has already held in the project, the
            sizing tool does not quietly take the better guess and compute. It stops, says which value it wanted
            to change and what it wanted to change it to, waits for an answer, and then replaces only the keys
            the engineer agreed to in that conversation. It treats a difference of capitalisation as no
            difference at all. A model that can silently overwrite a held input is a model you have to check
            line by line, which is the opposite of useful.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="limits" heading="What it does not do">
        <MarketingProse>
          <p>
            The capacity rating factor for VRLA comes from measured manufacturer discharge data in the eBatt
            catalogue, or from a selected product&apos;s own datasheet where its measured range covers the
            duty. For vented lead-acid it comes from one manufacturer&apos;s measured OPzS data. For
            nickel-cadmium it comes from a generic table nobody has validated against manufacturer data.
            Lithium is not sized by a rating factor at all: it has its own method, with every default named
            on the report. Nickel-cadmium and lithium sit outside IEEE 485 altogether. That is a limit, not
            a defect. The calculator displays the Peukert number because engineers expect to see it, then
            says on the screen, not in a footnote, that it does not apply it.
          </p>
          <p>
            The battery catalogue covers few ranges today. The DC system configurator searches an operator
            catalogue seeded with {fmt(DC_SYSTEM_COUNT)} systems from a vendor dataset, plus the systems
            other publishers list. Prices are indicative, which the configurator says above its own results,
            and each result names its own data vintage and review status. None of that is a reason to
            distrust the arithmetic. All of it is a reason to have a result independently verified before
            it goes into a procurement. What is built, switched off and not built is listed under{" "}
            <Link href="/features#not-built">Features</Link>.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingProse>
        <ul>
          {LINKS.map(([href, label]) => (
            <li key={href}>
              <Link href={href}>{label}</Link>
            </li>
          ))}
        </ul>
      </MarketingProse>
    </MarketingPage>
  );
}
