/**
 * Credits purchase page — server wrapper.
 * force-dynamic avoids opennextjs-cloudflare CDN 1-year caching of auth-gated pages.
 * Cookie presence check is a UX optimisation only — real authorization is enforced
 * by /api/credits/balance and /api/credits/purchase via getCurrentUser().
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getRequestTenantBrand } from "@/lib/tenant/brand";
import { siteSettingsOf } from "@/lib/tenant/site-settings";
import { pageMetadata } from "@/lib/seo/metadata";
import CreditsPageClient from "./CreditsPageClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Buy Credits | eBatt.ai",
    description:
      "Purchase report credits to unlock professional IEEE 485 and EN 50272-2 PDF reports and design packages.",
    index: false,
  });
}

export default async function CreditsPage(): Promise<React.ReactElement> {
  // EBATT-899: a waived site has no credits to buy — answer 404 before any cookie read.
  const brand = await getRequestTenantBrand();
  if (siteSettingsOf(brand).creditsWaived) notFound();
  const cookieStore = await cookies();
  if (!cookieStore.get("ebatt_session")) {
    redirect("/auth/login?returnTo=%2Fcredits");
  }
  return <CreditsPageClient />;
}
