/**
 * Battery Search page — server component wrapper.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 */
import type { Metadata } from "next";
import BatterySearchClient from "./BatterySearchClient";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    path: "/battery-search",
    title: "Battery Search | eBatt.ai",
    description: "Find the right battery for your application with context-aware search and scoring.",
  });
}

export default function BatterySearchPage(): React.ReactElement {
  return <BatterySearchClient />;
}
