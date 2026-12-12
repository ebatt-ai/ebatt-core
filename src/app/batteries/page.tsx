import type { Metadata } from "next";
import BatteryTableClient from "@/components/batteries/BatteryTableClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Battery Database — VRLA, LiFePO4, NiCd Specifications | eBatt.ai",
  description:
    "Browse industrial battery specifications. VRLA, LiFePO4, and NiCd batteries with discharge rate data, voltage ranges, and capacity details.",
  alternates: {
    canonical: "https://ebatt.ai/batteries",
  },
  openGraph: {
    title: "Battery Database | eBatt.ai",
    description:
      "Browse industrial battery specifications. VRLA, LiFePO4, and NiCd batteries with discharge rate data.",
    url: "https://ebatt.ai/batteries",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export default function BatteriesPage() {
  return <BatteryTableClient />;
}
