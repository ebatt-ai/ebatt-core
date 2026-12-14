import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo/metadata";

const PAGE_METADATA: Metadata = {
  title: "Methodology — eBatt Atlas | eBatt.ai",
  description:
    "How eBatt Atlas assesses battery manufacturers: the 6-component confidence model, weights, decay, evidence floors, Verified Vendor badge criteria, and the user-evidence gates now rolling out.",
  openGraph: {
    title: "Methodology — eBatt Atlas | eBatt.ai",
    description:
      "How eBatt Atlas assesses battery manufacturers: the 6-component confidence model, weights, decay, evidence floors, Verified Vendor badge criteria, and the user-evidence gates now rolling out.",
    url: "https://ebatt.ai/methodology",
    siteName: "eBatt.ai",
    type: "website",
  },
};
export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/methodology" })) };
}

// Single source for the rendered confidence-model table.
// MUST equal atlas/confidence/engine.py::WEIGHTS (ATLAS-009, repo ebatt-ai/atlas-agent)
// and PRD §6.3. If those weights change, this constant — and this page — MUST change in
// the same commit (transparency invariant; see SPEC §5 key content note).
const CONFIDENCE_MODEL = [
  {
    component: "Reference projects",
    weight: "30%",
    inputs: "count, age, scale, geographic diversity, verifiability",
  },
  {
    component: "Compliance certificates",
    weight: "20%",
    inputs: "standards held, currency (expired = 0), cert verifiability",
  },
  {
    component: "Manufacturer tier",
    weight: "15%",
    inputs: "allowlist tier, years operating, ownership stability",
  },
  {
    component: "Field-failure record",
    weight: "15%",
    inputs: "public incidents, recalls, advisories (penalty)",
  },
  {
    component: "Data freshness",
    weight: "10%",
    inputs: "days since last verification",
  },
  {
    component: "Verified user evidence",
    weight: "10%",
    inputs:
      "gated user-submitted reference projects + ratings (§6.3.6) — rolling out, not yet enforced",
  },
] as const;

// §6.3.6 anti-gaming gates — user-submitted evidence is admitted only behind these gates.
const USER_EVIDENCE_GATES = [
  {
    gate: "Identity verification",
    rule: "Submitter is a verified account; anonymous submissions are not scored.",
  },
  {
    gate: "Project verifiability",
    rule: "A submitted reference project must be independently checkable (named site, scale, commissioning date) before it can count.",
  },
  {
    gate: "Conflict-of-interest screen",
    rule: "Submissions from accounts affiliated with the manufacturer are excluded from that manufacturer's score.",
  },
  {
    gate: "Rate + duplicate limiting",
    rule: "Repeated or duplicated submissions are collapsed; volume alone cannot move a score.",
  },
  {
    gate: "Capped contribution",
    rule: "Verified user evidence contributes at most its 10% weight — it can never override hard evidence.",
  },
] as const;

const DECAY_BANDS = [
  {
    chemistry: "Mature lead-acid",
    speed: "Slow",
    halfLife: "~730-day half-life",
  },
  {
    chemistry: "Mainstream lithium",
    speed: "Medium",
    halfLife: "~365-day half-life",
  },
  {
    chemistry: "Emerging chemistries",
    speed: "Fast",
    halfLife: "~120-day half-life",
  },
] as const;

export default function MethodologyPage() {
  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 text-slate-300">
      <header className="mb-12">
        <h1 className="text-3xl sm:text-4xl font-bold text-slate-100 mb-4">
          How eBatt Atlas Works
        </h1>
        <p className="text-slate-400 text-lg leading-relaxed">
          eBatt Atlas assesses battery manufacturers on evidence, not
          relationships. This page publishes the full model: how a manufacturer
          enters Atlas, how its confidence score is computed, how that score
          decays and re-verifies, the hard floors that bound it, the criteria
          for the Verified Vendor badge, and the gates that govern
          user-submitted evidence. The scoring is auditable and evidence-based —
          not pay-to-play.
        </p>
        <p className="mt-4">
          <Link
            href="/methodology/adr"
            className="text-blue-400 hover:text-blue-300 transition-colors duration-200"
          >
            Adjudication records
          </Link>
        </p>
      </header>

      <section aria-labelledby="entry" className="mb-12">
        <h2
          id="entry"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          How a manufacturer enters Atlas
        </h2>
        <p className="leading-relaxed mb-4">
          Manufacturers are admitted through a reviewed sequence, not an open
          submission form:
        </p>
        <ol className="list-decimal list-inside space-y-2 leading-relaxed">
          <li>
            <span className="text-slate-200 font-medium">Discovery</span> — a
            candidate manufacturer is identified from market research,
            references, or direct outreach.
          </li>
          <li>
            <span className="text-slate-200 font-medium">CRM intake</span> —
            the candidate and its initial evidence are recorded for tracking.
          </li>
          <li>
            <span className="text-slate-200 font-medium">
              Human-in-the-loop review
            </span>{" "}
            — a reviewer validates the manufacturer&apos;s evidence pack against
            the confidence model before anything is published.
          </li>
          <li>
            <span className="text-slate-200 font-medium">Approval</span> — only
            after review does the manufacturer appear in Atlas with a computed
            confidence score.
          </li>
        </ol>
      </section>

      <section aria-labelledby="model" className="mb-12">
        <h2
          id="model"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          The confidence model
        </h2>
        <p className="leading-relaxed mb-6">
          A manufacturer&apos;s confidence score is a weighted combination of
          six components. The weights below are the exact weights the scoring
          engine uses; they sum to 100%.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">
              The six confidence-model components, their weights, and their
              inputs.
            </caption>
            <thead>
              <tr className="border-b border-slate-700">
                <th
                  scope="col"
                  className="py-3 pr-4 text-slate-200 font-semibold"
                >
                  Component
                </th>
                <th
                  scope="col"
                  className="py-3 pr-4 text-slate-200 font-semibold"
                >
                  Weight
                </th>
                <th
                  scope="col"
                  className="py-3 text-slate-200 font-semibold"
                >
                  Inputs
                </th>
              </tr>
            </thead>
            <tbody>
              {CONFIDENCE_MODEL.map((row) => (
                <tr
                  key={row.component}
                  className="border-b border-slate-800"
                >
                  <th
                    scope="row"
                    className="py-3 pr-4 text-slate-200 font-medium align-top"
                  >
                    {row.component}
                  </th>
                  <td className="py-3 pr-4 align-top tabular-nums">
                    {row.weight}
                  </td>
                  <td className="py-3 align-top text-slate-400">
                    {row.inputs}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="py-3 pr-4 text-slate-200 font-semibold">
                  Total
                </th>
                <td className="py-3 pr-4 text-slate-200 font-semibold tabular-nums">
                  100%
                </td>
                <td className="py-3" />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section aria-labelledby="decay" className="mb-12">
        <h2
          id="decay"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          Decay and re-verification
        </h2>
        <p className="leading-relaxed mb-4">
          Evidence ages. A confidence score is not a one-time stamp — it decays
          over time so that stale evidence carries less weight, and it recovers
          when a manufacturer is re-verified. Decay is{" "}
          <span className="text-slate-200">chemistry-aware</span>: the faster a
          chemistry&apos;s field behaviour and standards landscape move, the
          faster its evidence decays.
        </p>
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">
              Chemistry-aware decay bands.
            </caption>
            <thead>
              <tr className="border-b border-slate-700">
                <th scope="col" className="py-3 pr-4 text-slate-200 font-semibold">
                  Chemistry
                </th>
                <th scope="col" className="py-3 pr-4 text-slate-200 font-semibold">
                  Decay speed
                </th>
                <th scope="col" className="py-3 text-slate-200 font-semibold">
                  Approximate half-life
                </th>
              </tr>
            </thead>
            <tbody>
              {DECAY_BANDS.map((row) => (
                <tr key={row.chemistry} className="border-b border-slate-800">
                  <th
                    scope="row"
                    className="py-3 pr-4 text-slate-200 font-medium align-top"
                  >
                    {row.chemistry}
                  </th>
                  <td className="py-3 pr-4 align-top">{row.speed}</td>
                  <td className="py-3 align-top text-slate-400">
                    {row.halfLife}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="leading-relaxed">
          Re-verification resets the data-freshness component and refreshes the
          underlying evidence, restoring a score that decay has eroded. The
          cadence tracks the chemistry: fast-moving chemistries are re-verified
          more often than mature ones.
        </p>
      </section>

      <section aria-labelledby="floors" className="mb-12">
        <h2
          id="floors"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          Hard floors
        </h2>
        <p className="leading-relaxed mb-4">
          Two rules bound the score regardless of how strong the other evidence
          is:
        </p>
        <ul className="list-disc list-inside space-y-3 leading-relaxed">
          <li>
            <span className="text-slate-200 font-medium">
              Expired certificate → confidence 0.
            </span>{" "}
            A lapsed compliance certificate is treated as no certificate. The
            manufacturer cannot carry a confidence score on the strength of
            credentials it no longer holds.
          </li>
          <li>
            <span className="text-slate-200 font-medium">
              Cap of 60 without a qualifying reference project.
            </span>{" "}
            Confidence cannot exceed 60 unless the manufacturer has at least one
            verified reference project meeting a chemistry-aware age floor — at
            least 3 years in service for mature chemistries, at least 1 year for
            emerging ones. Paperwork alone cannot buy a high score; the product
            must have a verifiable track record in the field.
          </li>
        </ul>
      </section>

      <section aria-labelledby="badge" className="mb-12">
        <h2
          id="badge"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          Verified Vendor badge criteria
        </h2>
        <p className="leading-relaxed mb-4">
          The Verified Vendor badge is the only vendor badge in Atlas. It is{" "}
          <span className="text-slate-200">binary and earnable</span>: a
          manufacturer either meets the published criteria or it does not. The
          badge is awarded on evidence, not on any relationship with eBatt, and
          there is no paid or invited tier above it.
        </p>
        <p className="leading-relaxed mb-4">
          A manufacturer earns the badge by completing a full self-registration
          evidence pack:
        </p>
        <ul className="list-disc list-inside space-y-2 leading-relaxed">
          <li>Verified company identity and ownership.</li>
          <li>
            Current, independently checkable compliance certificates (no
            expired credentials).
          </li>
          <li>
            At least one verified reference project meeting the chemistry-aware
            age floor.
          </li>
          <li>A clean or fully disclosed field-failure record.</li>
        </ul>
        <p className="leading-relaxed mt-4 text-slate-400">
          The badge is criteria-only here — this page publishes what it takes to
          earn it; it does not award it.
        </p>
      </section>

      <section aria-labelledby="user-evidence" className="mb-12">
        <h2
          id="user-evidence"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          User-evidence anti-gaming gates
        </h2>
        <p className="leading-relaxed mb-4">
          <span className="text-slate-200 font-medium">
            Status: rolling out — not yet enforced.
          </span>{" "}
          The gates below are the published design for user-submitted evidence.
          Until this program ships, the verified-user-evidence component
          contributes 0 to every score — no user submission currently moves a
          manufacturer&apos;s confidence.
        </p>
        <p className="leading-relaxed mb-6">
          Users can contribute evidence — reference projects and ratings — but
          only through gates designed to keep the score honest. User evidence
          contributes at most its 10% weight and can never override hard
          evidence.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">
              The gates that govern user-submitted evidence.
            </caption>
            <thead>
              <tr className="border-b border-slate-700">
                <th scope="col" className="py-3 pr-4 text-slate-200 font-semibold">
                  Gate
                </th>
                <th scope="col" className="py-3 text-slate-200 font-semibold">
                  Rule
                </th>
              </tr>
            </thead>
            <tbody>
              {USER_EVIDENCE_GATES.map((row) => (
                <tr key={row.gate} className="border-b border-slate-800">
                  <th
                    scope="row"
                    className="py-3 pr-4 text-slate-200 font-medium align-top whitespace-nowrap"
                  >
                    {row.gate}
                  </th>
                  <td className="py-3 align-top text-slate-400">{row.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="onboarding" className="mb-4">
        <h2
          id="onboarding"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          Onboarding disclosure
        </h2>
        <p className="leading-relaxed">
          EverExceed was onboarded as the first manufacturer in eBatt Atlas due
          to a longstanding pre-launch relationship with the founder. They were
          assessed on the same evidence basis as every subsequent manufacturer
          and earned their confidence score on that basis alone.
        </p>
      </section>
    </main>
  );
}
