import type { Metadata } from "next";
import JsonLd from "@/components/seo/JsonLd";
import DcSystemConfigurator from "@/components/tools/CosmicDcSystemConfigurator";
import { DCSC_PAGE_VINTAGE_NOTICE } from "@/lib/dc-systems/vintage-disclaimer";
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
  title: "DC System Configurator — Free Online Tool | eBatt.ai",
  description:
    "Size a DC power system from your load profile and environment. Battery and charger system recommendations with indicative landed costs from a vendor catalog.",
  keywords: [
    "DC system sizing",
    "DC power system configurator",
    "battery charger sizing",
    "DC load profile",
    "stationary battery",
    "battery system recommendation",
  ],
  openGraph: {
    title: "DC System Configurator | eBatt.ai",
    description:
      "Size a DC power system from your load profile and environment. Battery and charger system recommendations with indicative landed costs.",
    url: "https://ebatt.ai/tools/dc-system-configurator",
    siteName: "eBatt.ai",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "DC System Configurator | eBatt.ai",
    description:
      "Size a DC power system from your load profile and environment. Battery and charger system recommendations with indicative landed costs.",
  },
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  const page = { ...PAGE_METADATA, ...(await pageMetadata({ path: "/tools/dc-system-configurator" })) };
  return brandPageMetadata(page, brand, "DC System Configurator");
}

// No offers block (plan D7a): unlike the IEEE-485 donor, this tool has no
// credit gating or paid tier — results simply require sign-in. Claiming a
// price/offer here would fail claim↔effect parity.
const jsonLdData = softwareApplicationJsonLd({
  path: "/tools/dc-system-configurator",
  name: "DC System Configurator",
  description:
    "Size a DC power system from your load profile and environment. Battery and charger system recommendations with indicative landed costs from a vendor catalog.",
  featureList: [
    "Load profile builder with continuous and momentary loads",
    "Environment and margin inputs",
    "Battery and charger system recommendation from a vendor catalog",
    "Indicative landed-cost comparison",
  ],
});

const JSON_LD = structuredDataGraph([
  organizationJsonLd(),
  websiteJsonLd(),
  breadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
    { name: "DC System Configurator", path: "/tools/dc-system-configurator" },
  ]),
  jsonLdData,
]);

export default function DcSystemConfiguratorPage() {
  return (
    <>
      <JsonLd data={JSON_LD} />
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/50">
          <div className="container mx-auto px-6 py-6">
            <h1 className="text-3xl font-bold text-white mb-2">
              DC System Configurator
            </h1>
            <p className="text-slate-400">
              Size a DC power system from your load profile and environment —
              battery and charger recommendations from a vendor catalog.
            </p>
            {/* EBATT-678 §4.8: names both sources, because publisher rows
                carry their own vintage. Page probes assert the substrings
                "2019–2020 vintage" / "2019–2020" and "indicative"
                (verify-dc-configurator-runtime, verify-dcsc-card-nav,
                verify-ebatt-463-…), and RA-678h asserts
                "publisher systems show their own vintage". Keep those substrings. */}
            <p className="mt-1 text-sm text-amber-300/90">
              {DCSC_PAGE_VINTAGE_NOTICE}
            </p>
          </div>
        </header>
        <main className="container mx-auto px-6 py-8">
          <DcSystemConfigurator />
        </main>
      </div>
    </>
  );
}
