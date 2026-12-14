/**
 * Publisher console page — server wrapper (EBATT-680 Sprint 1). force-dynamic
 * avoids opennextjs-cloudflare CDN caching of an auth-gated page. The cookie
 * presence check is a UX shortcut only; every rule is enforced by the
 * /api/v1/publisher/standard-systems routes. The seeding copy is computed here
 * (server-only module) so neither config nor the window module reaches the client.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import PublisherConsoleClient from "@/components/publisher/PublisherConsoleClient";
import { PUBLISHER_CONSOLE_PATH } from "@/lib/dc-systems/publisher-console-client";
import { buildSeedingCopy } from "@/lib/credits/seeding-copy";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Standard systems | eBatt.ai",
    description: "Maintain your organisation's DC standard-system range.",
    index: false,
  });
}

export default async function PublisherStandardSystemsPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  if (!cookieStore.get("ebatt_session")) {
    redirect(`/auth/login?returnTo=${encodeURIComponent(PUBLISHER_CONSOLE_PATH)}`);
  }
  return <PublisherConsoleClient seedingCopy={buildSeedingCopy(new Date())} />;
}
