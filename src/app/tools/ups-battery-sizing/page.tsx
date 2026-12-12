import type { Metadata } from "next";
import { UpsSizingForm } from "@/components/tools/UpsSizingForm";
import { UPS_METHOD_VERSION } from "@/lib/calculations/shared/ups-sizing-types";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "UPS Battery Sizing Calculator — Free Online Tool | eBatt.ai",
  description:
    "Size a UPS battery from a lithium module's printed constant-power table. The UPS-1 method returns the module count, the printed row it used and its provisional basis.",
  keywords: ["UPS battery sizing", "constant-power table", "lithium module", "battery backup"],
  alternates: { canonical: "https://ebatt.ai/tools/ups-battery-sizing" },
  openGraph: {
    title: "UPS Battery Sizing Calculator | eBatt.ai",
    description: "Size a UPS battery from a lithium module's printed constant-power table.",
    url: "https://ebatt.ai/tools/ups-battery-sizing",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), "UPS Battery Sizing");
}

export default function UpsBatterySizingPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="container mx-auto px-6 py-6">
          <h1 className="text-3xl font-bold text-white mb-2">UPS Battery Sizing</h1>
          <p className="text-slate-400">
            Size a UPS duty from a module&apos;s printed constant-power table. Method:{" "}
            {UPS_METHOD_VERSION}. Results carry a provisional stamp wherever the method estimates
            rather than reads the data.
          </p>
        </div>
      </header>
      <main className="container mx-auto px-6 py-8">
        <UpsSizingForm />
      </main>
    </div>
  );
}
