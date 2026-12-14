import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Battery, Wind, ArrowRight, Cpu, Gauge } from "lucide-react";
import JsonLd from "@/components/seo/JsonLd";
import InterviewWaitingPrompt from "@/components/interview/InterviewWaitingPrompt";
import NeedsSurveyCard from "@/components/interview/NeedsSurveyCard";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  breadcrumbJsonLd,
  organizationJsonLd,
  structuredDataGraph,
  websiteJsonLd,
} from "@/lib/seo/schema";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title:
    "Battery Engineering Calculators — IEEE 485 & H2 Venting | eBatt.ai",
  description:
    "Professional battery engineering calculators. IEEE 485 battery sizing and EN 50272-2 hydrogen venting calculations for industrial applications.",
  openGraph: {
    title: "Battery Engineering Calculators | eBatt.ai",
    description:
      "Professional battery engineering calculators. IEEE 485 battery sizing and EN 50272-2 hydrogen venting calculations.",
    url: "https://ebatt.ai/tools",
    siteName: "eBatt.ai",
    type: "website",
  },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  const page = { ...PAGE_METADATA, ...(await pageMetadata({ path: "/tools" })) };
  return brandPageMetadata(page, brand, "Battery Engineering Calculators");
}

const jsonLdData = {
  "@type": "CollectionPage",
  "@id": "https://ebatt.ai/tools#webpage",
  name: "Battery Engineering Calculators",
  description:
    "Professional battery engineering calculators for industrial applications",
  url: "https://ebatt.ai/tools",
  mainEntity: {
    "@type": "ItemList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "IEEE 485 Battery Sizing Calculator",
        url: "https://ebatt.ai/tools/ieee-485-battery-sizing",
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Hydrogen Venting Calculator",
        url: "https://ebatt.ai/tools/hydrogen-venting-calculator",
      },
      {
        "@type": "ListItem",
        position: 3,
        name: "DC System Configurator",
        url: "https://ebatt.ai/tools/dc-system-configurator",
      },
      {
        "@type": "ListItem",
        position: 4,
        name: "Hybrid Battery Calculator",
        url: "https://ebatt.ai/hybrid-calculator",
      },
      {
        "@type": "ListItem",
        position: 5,
        name: "UPS Battery Sizing",
        url: "https://ebatt.ai/tools/ups-battery-sizing",
      },
    ],
  },
};

const TOOLS_JSON_LD = structuredDataGraph([
  organizationJsonLd(),
  websiteJsonLd(),
  breadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
  ]),
  jsonLdData,
]);

export default function ToolsPage() {
  return (
    <>
      <JsonLd data={TOOLS_JSON_LD} />
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/50">
          <div className="container mx-auto px-6 py-6">
            <h1 className="text-3xl font-bold text-white mb-2">
              Battery Engineering Calculators
            </h1>
            <p className="text-slate-400">
              Professional battery sizing and hydrogen venting calculations for
              industrial applications
            </p>
          </div>
        </header>

        <main className="container mx-auto px-6 py-12">
          <Suspense fallback={null}>
            <InterviewWaitingPrompt />
          </Suspense>
          <Suspense fallback={null}>
            <NeedsSurveyCard audience="user" />
          </Suspense>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            {/* IEEE 485 Card */}
            <Link
              href="/tools/ieee-485-battery-sizing"
              className="group card p-8 card-hover block"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-blue-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-blue-500/30 transition-colors duration-200">
                  <Battery className="text-blue-400" size={24} />
                </div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-slate-100 mb-3 group-hover:text-blue-400 transition-colors">
                    Standby Battery Sizing
                  </h2>
                  <p className="text-slate-400 mb-4">
                    Size a standby battery for substation, UPS and
                    telecommunications DC systems: lead-acid by IEEE Std
                    485-2020, nickel-cadmium by IEEE Std 1115-2025, and lithium
                    (LFP) by eBatt&apos;s standby method.
                  </p>
                  <ul className="text-sm text-slate-500 space-y-1 mb-4">
                    <li>Lead-acid (VRLA, VLA) per IEEE Std 485-2020</li>
                    <li>Nickel-cadmium per IEEE Std 1115-2025</li>
                    <li>Lithium (LFP) standby sizing</li>
                    <li>Multi-step duty cycles and temperature correction</li>
                    <li>Professional PDF reports</li>
                  </ul>
                  <span className="inline-flex items-center gap-1 text-blue-400 text-sm font-medium group-hover:gap-2 transition-all">
                    Open Calculator <ArrowRight size={16} />
                  </span>
                </div>
              </div>
            </Link>

            {/* H2 Venting Card */}
            <Link
              href="/tools/hydrogen-venting-calculator"
              className="group card p-8 card-hover block"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-green-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-green-500/30 transition-colors duration-200">
                  <Wind className="text-green-400" size={24} />
                </div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-slate-100 mb-3 group-hover:text-green-400 transition-colors">
                    Hydrogen Venting Calculator
                  </h2>
                  <p className="text-slate-400 mb-4">
                    Calculate ventilation requirements for battery rooms per EN
                    50272-2. Ensure hydrogen gas safety compliance for lead-acid
                    installations.
                  </p>
                  <ul className="text-sm text-slate-500 space-y-1 mb-4">
                    <li>EN 50272-2 compliance</li>
                    <li>Gas generation rate calculations</li>
                    <li>Ventilation airflow requirements</li>
                    <li>Safety factor applications</li>
                  </ul>
                  <span className="inline-flex items-center gap-1 text-green-400 text-sm font-medium group-hover:gap-2 transition-all">
                    Open Calculator <ArrowRight size={16} />
                  </span>
                </div>
              </div>
            </Link>

            {/* DC System Configurator Card */}
            <Link
              href="/tools/dc-system-configurator"
              className="group card p-8 card-hover block"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-purple-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-purple-500/30 transition-colors duration-200">
                  <Cpu className="text-purple-400" size={24} />
                </div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-slate-100 mb-3 group-hover:text-purple-400 transition-colors">
                    DC System Configurator
                  </h2>
                  <p className="text-slate-400 mb-4">
                    Size a DC system — battery capacity and charger rating — from
                    your load profile and autonomy requirement.
                  </p>
                  <ul className="text-sm text-slate-500 space-y-1 mb-4">
                    <li>Load profile to battery capacity</li>
                    <li>Charger rating recommendations</li>
                    <li>Autonomy-driven sizing</li>
                    <li>DC bus configuration</li>
                  </ul>
                  <span className="inline-flex items-center gap-1 text-purple-400 text-sm font-medium group-hover:gap-2 transition-all">
                    Open Configurator <ArrowRight size={16} />
                  </span>
                </div>
              </div>
            </Link>

            {/* Hybrid Battery Calculator Card */}
            <Link
              href="/hybrid-calculator"
              className="group card p-8 card-hover block"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-cyan-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-cyan-500/30 transition-colors duration-200">
                  <Gauge className="text-cyan-400" size={24} />
                </div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-slate-100 mb-3 group-hover:text-cyan-400 transition-colors">
                    Hybrid Battery Calculator
                  </h2>
                  <p className="text-slate-400 mb-4">
                    Model a hybrid energy system combining battery storage with
                    additional sources for optimal sizing and dispatch.
                  </p>
                  <ul className="text-sm text-slate-500 space-y-1 mb-4">
                    <li>Hybrid source modelling</li>
                    <li>Battery + generation sizing</li>
                    <li>Dispatch optimisation</li>
                    <li>System-level energy balance</li>
                  </ul>
                  <span className="inline-flex items-center gap-1 text-cyan-400 text-sm font-medium group-hover:gap-2 transition-all">
                    Open Calculator <ArrowRight size={16} />
                  </span>
                </div>
              </div>
            </Link>

            {/* UPS Battery Sizing Card */}
            <Link
              href="/tools/ups-battery-sizing"
              className="group card p-8 card-hover block"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 bg-amber-500/20 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-amber-500/30 transition-colors duration-200">
                  <Battery className="text-amber-400" size={24} />
                </div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-slate-100 mb-3 group-hover:text-amber-400 transition-colors">
                    UPS Battery Sizing
                  </h2>
                  <p className="text-slate-400 mb-4">
                    Size a UPS duty from a lithium module&apos;s printed constant-power table.
                  </p>
                  <ul className="text-sm text-slate-500 space-y-1 mb-4">
                    <li>Constant-power table lookup</li>
                    <li>Module count for a load and duration</li>
                    <li>Printed row and provisional stamps</li>
                    <li>No interpolation across N/A cells</li>
                  </ul>
                  <span className="inline-flex items-center gap-1 text-amber-400 text-sm font-medium group-hover:gap-2 transition-all">
                    Open Calculator <ArrowRight size={16} />
                  </span>
                </div>
              </div>
            </Link>
          </div>
        </main>
      </div>
    </>
  );
}
