import React from "react";
import Link from "next/link";
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";

/**
 * HowItWorksStrip — cosmic landing "How it works" six-phase journey overview
 * (EBATT-321 Sprint 4). Content-only server component: no `"use client"`, no
 * hooks, no fetch. Renders the E1–E6 size→select→procure journey as a compact
 * grid with sign-up / Workspace CTAs. The hero "See How It Works" CTA anchors
 * to this section's `id="how-it-works"`.
 */
interface JourneyPhase {
  id: string; // "E1".."E6"
  title: string; // e.g. "Requirements"
  blurb: string; // one sentence
}

const PHASES: JourneyPhase[] = [
  {
    id: "E1",
    title: "Requirements",
    blurb: "Capture voltage, autonomy, and chemistry for the project.",
  },
  {
    id: "E2",
    title: "Electrical",
    blurb: "Size the battery and DC system to IEEE 485.",
  },
  {
    id: "E3",
    title: "Selection",
    blurb: "Match manufacturers and shortlist batteries.",
  },
  {
    id: "E4",
    title: "Mechanical",
    blurb: "Lay out the room and generate drawings.",
  },
  {
    id: "E5",
    title: "RFQ",
    blurb: "Request and compare vendor quotes.",
  },
  {
    id: "E6",
    title: "Package",
    blurb: "Assemble the deliverable set and check out.",
  },
];

// Copied verbatim from the hero CTA recipes (CosmicHomePage.tsx:68 / :75) so
// the strip's buttons match the landing surface exactly — no new theme token.
const RIM_CTA =
  "inline-flex items-center justify-center gap-2 rounded-sm font-sans transition-colors min-h-[44px] bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep px-5 py-3 text-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2";
const SURFACE_CTA =
  "inline-flex items-center justify-center gap-2 rounded-sm font-sans transition-colors min-h-[44px] bg-surface-raised border border-rim-hair text-ink hover:bg-surface focus-visible:bg-surface px-5 py-3 text-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2";

export default function HowItWorksStrip(): React.ReactElement {
  return (
    <section
      id="how-it-works"
      className="relative py-20 px-4 sm:px-6 lg:px-8 bg-bg-deep"
    >
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-12">
          <Kicker>How it works</Kicker>
          <h2 className="font-display text-3xl md:text-4xl text-ink-bright mt-3 mb-4">
            Size, select, and procure &mdash; in six phases
          </h2>
        </div>

        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {PHASES.map((p) => (
            <li key={p.id}>
              <Plate level={1} className="p-6 h-full">
                <span className="font-mono text-xs text-ink-3">{p.id}</span>
                <h3 className="font-display text-lg text-ink-bright mt-1 mb-2">
                  {p.title}
                </h3>
                <p className="text-ink-2 text-sm">{p.blurb}</p>
              </Plate>
            </li>
          ))}
        </ol>

        <div className="flex flex-col sm:flex-row gap-4 justify-center mt-12">
          <Link href="/auth/signup" className={RIM_CTA}>
            Get started &mdash; Free
          </Link>
          <Link href="/projects" className={SURFACE_CTA}>
            Open your Workspace
          </Link>
        </div>
      </div>
    </section>
  );
}
