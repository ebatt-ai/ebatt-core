import type { Metadata } from "next";
import BatteryDetailClient from "@/components/batteries/BatteryDetailClient";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ index: false });
}

export default function BatteryDetailPage() {
  return <BatteryDetailClient />;
}
