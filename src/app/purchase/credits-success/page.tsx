export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";
import CreditsSuccessContent from "@/components/purchase/CreditsSuccessContent";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ index: false });
}

export default function CreditsSuccessPage() {
  return <CreditsSuccessContent />;
}
