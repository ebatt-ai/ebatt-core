import Link from "next/link";
import { Battery, Zap, Shield, Calculator, Globe, FileText } from "lucide-react";
import EnergyEffects from "@/components/landing/EnergyEffects";
import JsonLd from "@/components/seo/JsonLd";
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

export default function LegacyHomePage() {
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
      <EnergyEffects />

      {/* Scrollable page content */}
      <div className="relative z-10">
        {/* Hero Section — transparent so globe shows through */}
        <section
          id="hero"
          className="relative min-h-screen px-4 sm:px-6 lg:px-8 flex flex-col pt-[26vh]"
        >
          <div className="relative max-w-7xl mx-auto w-full">
            <div className="text-center">
              <p className="text-lg md:text-xl font-medium tracking-widest text-blue-400/80 mb-4" style={{ textTransform: "none" }}>
                eBatt.ai
              </p>
              <h1 className="text-4xl md:text-6xl lg:text-7xl font-bold mb-6">
                <span className="text-gradient">
                  The world&apos;s first AI-powered
                  <br />
                  battery quote engine
                </span>
                <sup className="ml-1 align-super text-xs text-slate-400">
                  <Link href="/trust/first-claim" aria-label="Basis for this claim">*</Link>
                </sup>
              </h1>
              <p className="text-xl md:text-2xl text-white mb-4 max-w-3xl mx-auto">
                Making batteries more available
              </p>
              <p className="text-lg text-slate-200 mb-12 max-w-2xl mx-auto">
                Size, select, and procure industrial battery systems in
                minutes&nbsp;&mdash; not weeks. From IEEE&nbsp;485 compliance to
                manufacturer quotes, one platform replaces your spreadsheets,
                phone calls, and vendor lock-in.
              </p>

              <div className="flex flex-col sm:flex-row gap-4 justify-center mb-16">
                <Link
                  href="/tools"
                  className="btn-primary text-lg px-8 py-4 inline-flex items-center gap-2"
                >
                  <Calculator size={20} />
                  Start Sizing &mdash; Free
                </Link>
                <Link
                  href="#features"
                  className="btn-secondary text-lg px-8 py-4 inline-flex items-center gap-2"
                >
                  See How It Works
                </Link>
              </div>

              {/* Stats */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 max-w-2xl mx-auto">
                <div className="text-center">
                  <div className="text-3xl font-bold text-blue-400 mb-2">
                    First
                  </div>
                  <div className="text-slate-300">AI Battery Quote Engine</div>
                </div>
                <div className="text-center">
                  <div className="text-3xl font-bold text-blue-400 mb-2">
                    Zero
                  </div>
                  <div className="text-slate-300">Vendor Lock-in</div>
                </div>
                <div className="text-center">
                  <div className="text-3xl font-bold text-blue-400 mb-2">
                    Minutes
                  </div>
                  <div className="text-slate-300">Not Weeks</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Below-fold — opaque backgrounds to cover globe */}
        <section
          id="features"
          className="relative py-20 px-4 sm:px-6 lg:px-8 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950"
        >
          <div className="max-w-7xl mx-auto">
            <div className="text-center mb-16">
              <h2 className="text-3xl md:text-4xl font-bold mb-4 text-slate-100">
                Professional Engineering Tools
              </h2>
              <p className="text-lg text-slate-400 max-w-2xl mx-auto">
                No vendor lock-in. No enterprise contracts. IEEE&nbsp;485 battery
                sizing and EN&nbsp;50272-2 hydrogen venting &mdash; standards-compliant
                calculations with professional PDF output.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* IEEE 485 Calculator */}
              <div className="card p-8 card-hover group">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-blue-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-blue-500/30 transition-colors duration-200">
                    <Battery className="text-blue-400" size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-slate-100 mb-3">
                      Standby Battery Sizing
                    </h3>
                    <p className="text-slate-400 mb-4">
                      Procurement-agnostic battery sizing that works with any
                      manufacturer. Your sizing doesn&apos;t change when procurement
                      switches vendors. Professional PDF reports ready for
                      submittal.
                    </p>
                    <ul className="text-sm text-slate-500 space-y-1">
                      <li>• Lead-acid per IEEE 485-2020, NiCd per IEEE 1115-2025</li>
                      <li>• Lithium (LFP) standby sizing</li>
                      <li>• Any manufacturer &mdash; no vendor lock-in</li>
                      <li>• Temperature correction &amp; load profiles</li>
                      <li>• Professional PDF sizing reports</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Hydrogen Venting Calculator */}
              <div className="card p-8 card-hover group">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-green-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-green-500/30 transition-colors duration-200">
                    <Zap className="text-green-400" size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-slate-100 mb-3">
                      Hydrogen Venting Analysis
                    </h3>
                    <p className="text-slate-400 mb-4">
                      Hydrogen venting calculated to EN&nbsp;50272-2 and
                      IEC&nbsp;62485-2. Stop guessing ventilation
                      requirements &mdash; get compliance-ready results and
                      professional PDF documentation.
                    </p>
                    <ul className="text-sm text-slate-500 space-y-1">
                      <li>• H&#8322; gas generation rate calculations</li>
                      <li>• Ventilation airflow &amp; aperture sizing</li>
                      <li>• VRLA, vented lead-acid, and NiCd support</li>
                      <li>• Compliance-ready PDF reports</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>

            {/* Why Choose eBatt.ai */}
            <div className="mt-20">
              <div className="text-center mb-12">
                <h2 className="text-3xl font-bold mb-4 text-slate-100">
                  Why Choose eBatt.ai?
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                <div className="text-center">
                  <div className="w-16 h-16 bg-blue-500/20 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Globe className="text-blue-400" size={28} />
                  </div>
                  <h3 className="text-xl font-semibold text-slate-100 mb-3">
                    End-to-End
                  </h3>
                  <p className="text-slate-400">
                    IEEE 485 sizing, battery selection, 3D room layout and
                    quoting in one workflow, with a published adjudication trail.
                  </p>
                </div>

                <div className="text-center">
                  <div className="w-16 h-16 bg-green-500/20 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Shield className="text-green-400" size={28} />
                  </div>
                  <h3 className="text-xl font-semibold text-slate-100 mb-3">
                    Procurement-Agnostic
                  </h3>
                  <p className="text-slate-400">
                    Works with any battery manufacturer. Your sizing doesn&apos;t
                    change when procurement switches vendors. Stop recalculating.
                  </p>
                </div>

                <div className="text-center">
                  <div className="w-16 h-16 bg-purple-500/20 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <FileText className="text-purple-400" size={28} />
                  </div>
                  <h3 className="text-xl font-semibold text-slate-100 mb-3">
                    Engineer-Ready Output
                  </h3>
                  <p className="text-slate-400">
                    Professional PDF reports ready for submittals. Full
                    methodology. Standards references. Sign off and submit.
                  </p>
                </div>
              </div>
            </div>

            <WhatEngineersSay />

            {/* CTA Section */}
            <div className="mt-20 text-center">
              <div className="card p-12 max-w-3xl mx-auto">
                <h2 className="text-3xl font-bold mb-4 text-slate-100">
                  Your next battery project starts here
                </h2>
                <p className="text-lg text-slate-400 mb-8">
                  Free calculations. Professional PDFs. No vendor lock-in.
                </p>
                <Link
                  href="/tools"
                  className="btn-primary text-lg px-8 py-4 inline-flex items-center gap-2"
                >
                  <Calculator size={20} />
                  Start Sizing &mdash; Free
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
