import Link from "next/link";
import { Battery, Calculator, Zap } from "lucide-react";
import EnergyEffectsReducedMotion from "@/components/landing/EnergyEffectsReducedMotion";
import JsonLd from "@/components/seo/JsonLd";
import { EbattMark } from "@/components/ui/EbattMark";
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";
import { SampleOutputPanel } from "@/components/landing/SampleOutputPanel";
import { TrustStrip } from "@/components/landing/TrustStrip";
import HowItWorksStrip from "@/components/landing/HowItWorksStrip";
import WhatEngineersSay from "@/components/testimonials/WhatEngineersSay";
import { homepageJsonLd } from "@/lib/seo/calculator-offer";
import {
  organizationJsonLd,
  structuredDataGraph,
  websiteJsonLd,
} from "@/lib/seo/schema";

const HOME_JSON_LD = structuredDataGraph([
  organizationJsonLd(),
  websiteJsonLd(),
  homepageJsonLd,
]);

export default function CosmicHomePage() {
  return (
    <>
      <JsonLd data={HOME_JSON_LD} />
      {/* Fixed viewport backdrop — globe + effects
          On iOS Safari / touch devices, position:fixed inside scrollable
          containers causes rendering glitches. Use absolute positioning
          on small screens as a safe fallback — parallax effect is lost
          but layout is correct. */}
      <div
        className="absolute md:fixed left-0 right-0 bottom-0 z-0"
        style={{
          top: "-13.3vh",
          backgroundImage: "url('/images/landing-bg.png')",
          backgroundSize: "cover",
          backgroundPosition: "bottom center",
          backgroundColor: "#020617",
        }}
      />
      <EnergyEffectsReducedMotion />

      {/* Scrollable page content */}
      <div className="relative z-10">
        {/* Hero Section — transparent so globe shows through */}
        <section
          id="hero"
          className="relative min-h-screen px-4 sm:px-6 lg:px-8 flex flex-col pt-[26vh]"
        >
          <div className="relative max-w-7xl mx-auto w-full">
            <div className="text-center">
              {/* Wordmark — replaces gradient-clipped super-headline (FR-land-4) */}
              <div className="flex justify-center mb-6">
                <EbattMark size="lg" />
              </div>

              <h1 className="font-display text-4xl md:text-6xl lg:text-7xl text-ink-bright mb-6">
                The world&apos;s first AI-powered
                <br />
                battery quote engine
                <sup className="ml-1 align-super text-xs text-ink-3">
                  <Link href="/trust/first-claim" aria-label="Basis for this claim">*</Link>
                </sup>
              </h1>

              <p className="text-xl md:text-2xl text-ink mb-4 max-w-3xl mx-auto">
                Making batteries more available
              </p>

              <p className="text-lg text-ink-2 mb-12 max-w-2xl mx-auto">
                Size, select, and procure industrial battery systems in
                minutes&nbsp;&mdash; not weeks. From IEEE&nbsp;485 compliance to
                manufacturer quotes, one platform replaces your spreadsheets,
                phone calls, and vendor lock-in.
              </p>

              {/* CTAs — bare <Link> styled with Button visual recipe to avoid nested-interactive HTML */}
              <div className="flex flex-col sm:flex-row gap-4 justify-center mb-8">
                <Link
                  href="/tools"
                  className="inline-flex items-center justify-center gap-2 rounded-sm font-sans transition-colors min-h-[44px] bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep px-5 py-3 text-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2"
                >
                  <Calculator size={20} aria-hidden="true" />
                  Start Sizing &mdash; Free
                </Link>
                <Link
                  href="#how-it-works"
                  className="inline-flex items-center justify-center gap-2 rounded-sm font-sans transition-colors min-h-[44px] bg-surface-raised border border-rim-hair text-ink hover:bg-surface focus-visible:bg-surface px-5 py-3 text-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2"
                >
                  See How It Works
                </Link>
              </div>

              {/* Sample output panel — below CTAs, above trust strip (FR-land-sample-1) */}
              <SampleOutputPanel className="mt-6 max-w-2xl mx-auto" />

            </div>
          </div>
        </section>

        {/* How it works — six-phase journey overview (EBATT-321 Sprint 4) */}
        <HowItWorksStrip />

        {/* Below-fold — cosmic restyled features section */}
        <section
          id="features"
          className="relative py-20 px-4 sm:px-6 lg:px-8 bg-bg-deep"
        >
          <div className="max-w-7xl mx-auto">
            <div className="text-center mb-12">
              <Kicker>Professional Tools</Kicker>
              <h2 className="font-display text-3xl md:text-4xl text-ink-bright mt-3 mb-4">
                Professional Engineering Tools
              </h2>
              <p className="text-lg text-ink-2 max-w-2xl mx-auto">
                No vendor lock-in. No enterprise contracts. IEEE&nbsp;485 battery
                sizing and EN&nbsp;50272-2 hydrogen venting &mdash; standards-compliant
                calculations with professional PDF output.
              </p>
            </div>

            {/* Trust strip — final placement per FR-land-trust-4 */}
            <TrustStrip className="mb-16 max-w-4xl mx-auto" />

            {/* Calculator tiles */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-20">
              {/* IEEE 485 tile */}
              <Plate level={1} className="p-8">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-rim/15 border border-rim/30 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Battery className="text-rim" size={24} />
                  </div>
                  <div>
                    <h3 className="font-display text-xl text-ink-bright mb-3">
                      Standby Battery Sizing
                    </h3>
                    <p className="text-ink-2 mb-4">
                      Procurement-agnostic battery sizing that works with any
                      manufacturer. Your sizing doesn&apos;t change when procurement
                      switches vendors. Professional PDF reports ready for
                      submittal.
                    </p>
                    <ul className="text-ink-3 font-mono text-xs space-y-1">
                      <li>• Lead-acid per IEEE 485-2020, NiCd per IEEE 1115-2025</li>
                      <li>• Lithium (LFP) standby sizing</li>
                      <li>• Any manufacturer &mdash; no vendor lock-in</li>
                      <li>• Temperature correction &amp; load profiles</li>
                      <li>• Professional PDF sizing reports</li>
                    </ul>
                  </div>
                </div>
              </Plate>

              {/* Hydrogen Venting tile */}
              <Plate level={1} className="p-8">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-warm/15 border border-warm/30 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Zap className="text-warm" size={24} />
                  </div>
                  <div>
                    <h3 className="font-display text-xl text-ink-bright mb-3">
                      Hydrogen Venting Analysis
                    </h3>
                    <p className="text-ink-2 mb-4">
                      Hydrogen venting calculated to EN&nbsp;50272-2 and
                      IEC&nbsp;62485-2. Stop guessing ventilation
                      requirements &mdash; get compliance-ready results and
                      professional PDF documentation.
                    </p>
                    <ul className="text-ink-3 font-mono text-xs space-y-1">
                      <li>• H&#8322; gas generation rate calculations</li>
                      <li>• Ventilation airflow &amp; aperture sizing</li>
                      <li>• VRLA, vented lead-acid, and NiCd support</li>
                      <li>• Compliance-ready PDF reports</li>
                    </ul>
                  </div>
                </div>
              </Plate>
            </div>

            <WhatEngineersSay />

            {/* CTA card */}
            <Plate level={2} className="p-12 max-w-3xl mx-auto text-center">
              <h2 className="font-display text-3xl text-ink-bright mb-4">
                Your next battery project starts here
              </h2>
              <p className="text-lg text-ink-2 mb-8">
                Free calculations. Professional PDFs. No vendor lock-in.
              </p>
              <Link
                href="/tools"
                className="inline-flex items-center justify-center gap-2 rounded-sm font-sans transition-colors min-h-[44px] bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep px-8 py-4 text-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2"
              >
                <Calculator size={20} aria-hidden="true" />
                Start Sizing &mdash; Free
              </Link>
            </Plate>
          </div>
        </section>
      </div>
    </>
  );
}
