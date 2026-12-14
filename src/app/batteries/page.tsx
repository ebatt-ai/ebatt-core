import type { Metadata } from "next";
import BatteryTableClient from "@/components/batteries/BatteryTableClient";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "Battery Database — VRLA, VLA and LiFePO4 Specifications | eBatt.ai",
  description:
    "Browse industrial battery specifications. VRLA, VLA, and LiFePO4 batteries with discharge rate data, voltage ranges, and capacity details.",
  openGraph: {
    title: "Battery Database | eBatt.ai",
    description:
      "Browse industrial battery specifications. VRLA, VLA, and LiFePO4 batteries with discharge rate data.",
    url: "https://ebatt.ai/batteries",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/batteries" })) };
}

export default function BatteriesPage() {
  return <BatteryTableClient />;
}
