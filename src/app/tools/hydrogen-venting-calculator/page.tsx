import type { Metadata } from "next";
import { HydrogenVentingCalculator } from "@/components/tools/HydrogenVentingCalculator";
import { readUiFlag } from "@/lib/flags/ui-flag";
import JsonLd from "@/components/seo/JsonLd";
import { calculatorOfferDescription } from "@/lib/seo/calculator-offer";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  breadcrumbJsonLd,
  organizationJsonLd,
  softwareApplicationJsonLd,
  structuredDataGraph,
  websiteJsonLd,
} from "@/lib/seo/schema";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title:
    "Hydrogen Venting Calculator — EN 50272-2 Compliance | eBatt.ai",
  description:
    "Calculate ventilation requirements for battery rooms per EN 50272-2. Ensure hydrogen gas safety compliance for lead-acid battery installations.",
  keywords: [
    "hydrogen venting calculator",
    "EN 50272-2",
    "battery room ventilation",
    "hydrogen gas safety",
    "battery room design",
    "ventilation requirements",
  ],
  openGraph: {
    title: "Hydrogen Venting Calculator — EN 50272-2 | eBatt.ai",
    description:
      "Calculate ventilation requirements for battery rooms per EN 50272-2. Ensure hydrogen gas safety compliance for lead-acid battery installations.",
    url: "https://ebatt.ai/tools/hydrogen-venting-calculator",
    siteName: "eBatt.ai",
    type: "website",
    images: [
      {
        url: "https://ebatt.ai/images/og-h2-venting.png",
        width: 1200,
        height: 630,
        alt: "Hydrogen Venting Calculator — EN 50272-2 — eBatt.ai",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Hydrogen Venting Calculator — EN 50272-2 | eBatt.ai",
    description:
      "Calculate ventilation requirements for battery rooms per EN 50272-2. Ensure hydrogen gas safety compliance for lead-acid battery installations.",
    images: ["https://ebatt.ai/images/og-h2-venting.png"],
  },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  const page = { ...PAGE_METADATA, ...(await pageMetadata({ path: "/tools/hydrogen-venting-calculator" })) };
  return brandPageMetadata(page, brand, "Hydrogen Venting Calculator — EN 50272-2");
}

const jsonLdData = softwareApplicationJsonLd({
  path: "/tools/hydrogen-venting-calculator",
  name: "Hydrogen Venting Calculator",
  description:
    "Calculate ventilation requirements for battery rooms per EN 50272-2. Ensure hydrogen gas safety compliance for lead-acid battery installations.",
  featureList: [
    "EN 50272-2 compliance",
    "Gas generation rate calculations",
    "Ventilation airflow requirements",
    "Safety factor applications",
    "Professional PDF reports",
  ],
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
    description: calculatorOfferDescription(),
  },
});

const JSON_LD = structuredDataGraph([
  organizationJsonLd(),
  websiteJsonLd(),
  breadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
    { name: "Hydrogen Venting Calculator", path: "/tools/hydrogen-venting-calculator" },
  ]),
  jsonLdData,
]);

export default async function HydrogenVentingCalculatorPage() {
  const ui = await readUiFlag();
  return (
    <>
      <JsonLd data={JSON_LD} />
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/50">
          <div className="container mx-auto px-6 py-6">
            <h1 className="text-3xl font-bold text-white mb-2">
              Hydrogen Venting Calculator
            </h1>
            <p className="text-slate-400">
              EN 50272-2 compliant ventilation calculations for battery rooms
            </p>
          </div>
        </header>
        <main className="container mx-auto px-6 py-8">
          <HydrogenVentingCalculator ui={ui} />
        </main>
      </div>
    </>
  );
}
