import type { Metadata } from "next";
import { IEEE485SizingCalculator } from "@/components/tools/IEEE485SizingCalculator";
import { readUiFlag } from "@/lib/flags/ui-flag";
import JsonLd from "@/components/seo/JsonLd";
import { calculatorOfferDescription } from "@/lib/seo/calculator-offer";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title:
    "IEEE 485 Battery Sizing Calculator — Free Online Tool | eBatt.ai",
  description:
    "Calculate battery capacity per IEEE 485 standard. Professional-grade sizing for substation, UPS, and telecommunications DC systems. Free for 3 uses.",
  keywords: [
    "IEEE 485",
    "battery sizing calculator",
    "battery capacity calculator",
    "substation battery sizing",
    "DC system battery",
    "UPS battery sizing",
    "stationary battery",
  ],
  alternates: {
    canonical: "https://ebatt.ai/tools/ieee-485-battery-sizing",
  },
  openGraph: {
    title: "IEEE 485 Battery Sizing Calculator | eBatt.ai",
    description:
      "Calculate battery capacity per IEEE 485 standard. Professional-grade sizing for substation, UPS, and telecommunications DC systems.",
    url: "https://ebatt.ai/tools/ieee-485-battery-sizing",
    siteName: "eBatt.ai",
    type: "website",
    images: [
      {
        url: "https://ebatt.ai/images/og-ieee485.png",
        width: 1200,
        height: 630,
        alt: "IEEE 485 Battery Sizing Calculator — eBatt.ai",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "IEEE 485 Battery Sizing Calculator | eBatt.ai",
    description:
      "Calculate battery capacity per IEEE 485 standard. Professional-grade sizing for substation, UPS, and telecommunications DC systems.",
    images: ["https://ebatt.ai/images/og-ieee485.png"],
  },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), "IEEE 485 Battery Sizing Calculator");
}

const jsonLdData = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "IEEE 485 Battery Sizing Calculator",
  applicationCategory: "EngineeringApplication",
  operatingSystem: "Web",
  url: "https://ebatt.ai/tools/ieee-485-battery-sizing",
  description:
    "Calculate battery capacity per IEEE 485 standard. Professional-grade sizing for substation, UPS, and telecommunications DC systems.",
  featureList: [
    "IEEE 485 compliance",
    "Multi-step duty cycle support",
    "Temperature correction",
    "Aging factor calculation",
    "Professional PDF reports",
  ],
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
    description: calculatorOfferDescription(),
  },
  creator: {
    "@type": "Organization",
    name: "eBatt.ai",
    url: "https://ebatt.ai",
  },
};

export default async function IEEE485BatterySizingPage() {
  const ui = await readUiFlag();
  return (
    <>
      <JsonLd data={jsonLdData} />
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/50">
          <div className="container mx-auto px-6 py-6">
            <h1 className="text-3xl font-bold text-white mb-2">
              IEEE 485 Battery Sizing Calculator
            </h1>
            <p className="text-slate-400">
              Professional battery sizing calculations following IEEE 485-2020
              standards
            </p>
            {/* Accuracy notice — copy lives in IEEE485_ACCURACY_NOTICE so this
                and the PDF report cannot drift. See issues #697 and #700. */}
            <div
              role="alert"
              data-testid="ieee485-accuracy-notice"
              className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3"
            >
              <p className="text-sm font-semibold text-amber-300">
                {IEEE485_ACCURACY_NOTICE.heading}
              </p>
              <p className="mt-1 text-sm text-amber-200/90">
                {IEEE485_ACCURACY_NOTICE.body}
              </p>
            </div>
          </div>
        </header>
        <main className="container mx-auto px-6 py-8">
          <IEEE485SizingCalculator ui={ui} />
        </main>
      </div>
    </>
  );
}
